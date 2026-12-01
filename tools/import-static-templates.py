import subprocess, json, os

root = "/var/www/sci-templates"
croot = "/tmp/sci-templates"
admin = "6afefc4486b3a895f1e445d6"


def mongosh(js):
    p = subprocess.run(
        ["docker", "exec", "ayakaleaf-mongo", "mongosh", "--quiet", "sharelatex", "--eval", js],
        capture_output=True, text=True, timeout=20,
    )
    if p.returncode:
        raise RuntimeError(p.stderr[:500])
    return p.stdout.strip()


for d in sorted(os.listdir(root)):
    if not os.path.isdir(os.path.join(root, d)):
        continue
    js = (
        "const r=db.templates.findOneAndUpdate({name:%s},{$set:{name:%s,"
        'category:"/templates/all",description:"Entropyorder LaTeX template %s",'
        'license:"CC BY 4.0",mainFile:"main.tex",compiler:"pdflatex",'
        'language:"zh-CN",owner:ObjectId("%s"),version:1,lastUpdated:new Date()}},'
        '{upsert:true,returnDocument:"after"}); print(r._id.toString())'
        % (json.dumps(d), json.dumps(d), d, admin)
    )
    tid = mongosh(js)
    for fmt, host_path, in_path in (("pdf", os.path.join(root, d, "main.pdf"), os.path.join(croot, d, "main.pdf")),
                      ("zip", os.path.join(root, d, d + ".zip"), os.path.join(croot, d, d + ".zip"))):
        p = subprocess.run(
            ["docker", "exec", "ayakaleaf", "curl", "-sS", "-o", "/dev/null",
             "-w", "%{http_code}", "-X", "POST", "--data-binary", "@" + in_path,
             f"http://127.0.0.1:3009/template/{tid}/v/1/{fmt}"],
            capture_output=True, text=True, timeout=30,
        )
        print(d, fmt, tid, p.stdout.strip(), p.stderr.strip()[:100])
print("templates", mongosh("db.templates.countDocuments()"))