#!/usr/bin/env python3
"""Publish Entro LaTeX templates into this Overleaf instance as gallery templates."""
import http.cookiejar, json, os, re, sys, uuid, urllib.parse, urllib.request

BASE = 'https://sci.entropyorder.net'
ZIP_DIR = '/tmp/overleaf'
CREDS = '/root/ayakaleaf-admin.txt'
TITLES = {
 '01-brief':'短介绍','02-dataset':'数据集说明','03-report':'技术报告','04-memo':'说明文',
 '05-notice':'通知公告','06-letter':'正式函件','07-proposal':'方案','08-minutes':'会议纪要',
 '09-weekly':'周报','10-quote':'报价单','11-invoice':'结算单','12-contract':'合同',
 '13-nda':'保密协议','14-compliance':'合规声明','15-datasheet':'交付规格',
 '16-certificate':'证明','17-slides':'幻灯片','18-handbook':'手册'}

def creds():
    raw = open(CREDS, encoding='utf-8').read().replace('\\n', '\n')
    d = dict(l.split('=', 1) for l in raw.splitlines() if '=' in l)
    return d['email'].strip(), d['password'].strip()

def csrf_of(html):
    return re.search(r'name="ol-csrfToken" content="([^"]+)"', html).group(1)

class Client:
    def __init__(self):
        jar = http.cookiejar.CookieJar()
        self.op = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(jar))
        self.csrf = None

    def login(self):
        email, password = creds()
        self.csrf = csrf_of(self.op.open(BASE + '/login').read().decode())
        data = urllib.parse.urlencode({'_csrf': self.csrf, 'email': email, 'password': password}).encode()
        self.op.open(BASE + '/login', data).read()
        self.csrf = csrf_of(self.op.open(BASE + '/project').read().decode())

    def post(self, path, data, ctype):
        req = urllib.request.Request(BASE + path, data=data, headers={'X-CSRF-Token': self.csrf, 'Content-Type': ctype})
        return self.op.open(req).read().decode()

    def upload(self, path, name):
        b = '----entro' + uuid.uuid4().hex
        parts = []
        parts.append(('--%s\r\nContent-Disposition: form-data; name="name"\r\n\r\n%s\r\n' % (b, name)).encode())
        parts.append(('--%s\r\nContent-Disposition: form-data; name="qqfile"; filename="%s"\r\nContent-Type: application/zip\r\n\r\n' % (b, name)).encode())
        parts.append(open(path, 'rb').read())
        parts.append(('\r\n--%s--\r\n' % b).encode())
        return json.loads(self.post('/project/new/upload', b''.join(parts), 'multipart/form-data; boundary=' + b))

def main():
    only = sys.argv[1] if len(sys.argv) > 1 else None
    c = Client(); c.login()
    names = sorted(n for n in os.listdir(ZIP_DIR) if n.endswith('.zip'))
    if only:
        names = [n for n in names if n.startswith(only)]
    ok = 0
    for fn in names:
        key = fn[:-4]
        try:
            info = c.upload(os.path.join(ZIP_DIR, fn), fn)
        except urllib.error.HTTPError as e:
            print(key, 'UPLOAD-FAIL', e.code, e.read().decode()[:200]); continue
        pid = info.get('project_id')
        if not pid:
            print(key, 'no project_id', info); continue
        try:
            c.post('/project/' + pid + '/settings', json.dumps({'compiler': 'xelatex'}).encode(), 'application/json')
            comp = json.loads(c.post('/project/' + pid + '/compile', json.dumps({'draft': False, 'check': 'silent', 'incrementalCompilesEnabled': False}).encode(), 'application/json'))
            build = None
            for f in comp.get('outputFiles', []):
                m = re.search(r'/build/([^/]+)/', f.get('url', ''))
                if m:
                    build = m.group(1); break
            if comp.get('status') != 'success':
                print(key, 'COMPILE-FAIL', comp.get('status'))
                logs = [f for f in comp.get('outputFiles', []) if f.get('path', '').endswith('output.log')]
                if logs:
                    print(c.op.open(BASE + logs[0]['url']).read().decode(errors='replace')[-600:])
                continue
            form = urllib.parse.urlencode({
                'name': '熵基 · ' + TITLES.get(key, key),
                'category': '/templates/internal',
                'license': '内部使用',
                'descriptionMD': TITLES.get(key, key),
                'authorMD': '北京熵基秩序科技有限公司',
                'build': build or '',
                'override': 'true',
            }).encode()
            out = json.loads(c.post('/template/new/' + pid, form, 'application/x-www-form-urlencoded'))
        except urllib.error.HTTPError as e:
            print(key, 'PUBLISH-FAIL', e.code, e.read().decode()[:200]); continue
        print(key, 'ok', pid, out.get('templateId'), 'v' + str(out.get('version')))
        ok += 1
    print('published', ok, 'of', len(names))

if __name__ == '__main__':
    main()
