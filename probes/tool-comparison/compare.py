import json,re,subprocess,sqlite3,glob,sys,collections as C
import os
R=os.path.dirname(os.path.abspath(__file__))+'/../../scenarios/returns-and-refunds/'
sample=[l.split() for l in open(os.path.dirname(os.path.abspath(__file__))+'/sample.txt') if l.strip()]
t=open(R+'impact-test.md').read(); aff=t[t.index('## Found'):t.index('## False alarms')]
truth={}
for l in aff.split('\n'):
    m=re.match(r'\| \[(\w{7})\]',l)
    if m: truth[m[1]]={int(x) for x in re.findall(r'\[RR-(\d+)\]',l)}
def methods(sem):
    by=C.defaultdict(list)
    for e in sem['entities']:
        if e['entityType'] in('method','function'): by[e['filePath']].append((e['startLine'],e['endLine'],e['name'].split('.')[-1]))
    return by
def at(by,f,a,b):
    return {(f,n) for s,e,n in by.get(f,[]) if s<=b and e>=a} or {(f,None)}
base=methods(json.load(open('wt/base.sem.json')))
links=C.defaultdict(set); files=C.defaultdict(set)
for p in glob.glob(R+'RR-*.md'):
    n=int(re.search(r'RR-(\d+)',p)[1])
    for f,l in re.findall(r'blob/v3\.2\.0/([^#)\s]+)#L(\d+)',open(p).read()):
        files[f].add(n)
        for k in at(base,f,int(l),int(l)): links[k].add(n)
def changed(c,by):
    out=subprocess.run(['git','-C','solidus-full','show','-U0','--format=','--no-renames',c],capture_output=True,text=True,errors='replace').stdout
    s=set(); fs=set(); f=None
    for l in out.split('\n'):
        if l.startswith('--- '): f=l[6:] if l!='--- /dev/null' else None
        elif l.startswith('+++ ') and f is None and l!='+++ /dev/null': f=l[6:]
        elif l.startswith('@@'):
            m=re.match(r'@@ -(\d+)(?:,(\d+))?',l); a=int(m[1]); n=int(m[2] or 1)
            fs.add(f)
            if re.search(r'(^|/)spec/|testing_support',f): continue
            s|=at(by,f,a,a+max(n-1,0))
    return s,fs
def g_sem(c):
    d=json.load(open(f'wt/{c}.sem.json')); k={}
    for e in d['entities']: k[e['id']]=(e['filePath'],e['name'].split('.')[-1] if e['entityType'] in('method','function') else None)
    return [(k[e['fromEntity']],k[e['toEntity']]) for e in d['edges'] if e['refType']=='calls' and e['fromEntity'] in k and e['toEntity'] in k]
def g_cg(c):
    q=sqlite3.connect(f'file:wt/{c}/.codegraph/codegraph.db?immutable=1',uri=True)
    k={i:(f,n if kd in('method','function') else None) for i,kd,n,f in q.execute('select id,kind,name,file_path from nodes')}
    return [(k[a],k[b]) for a,b in q.execute("select source,target from edges where kind in ('calls','references','instantiates')")]
def g_gf(c):
    d=json.load(open(f'wt/{c}/graphify-out/graph.json')); k={}
    for n in d['nodes']: 
        lb=n['label']; k[n['id']]=(n.get('source_file'),lb.strip('.').removesuffix('()').split('.')[-1] if lb.endswith('()') else None)
    return [(k[e['source']],k[e['target']]) for e in (d.get('links') or d['edges']) if e['relation'] in('calls','indirect_call') and e['source'] in k and e['target'] in k]
def reach(s,edges,depth):
    back=C.defaultdict(set)
    for a,b in edges:
        if b[1] and a!=b: back[b].add(a)
    seen=set(s); cur=s
    for _ in range(depth):
        cur={a for x in cur for a in back.get(x,())}-seen; seen|=cur
    return seen
res=C.defaultdict(dict); err=C.Counter()
for _,c in sample:
    by=methods(json.load(open(f'wt/{c}.sem.json'))); s,fs=changed(c,by)
    res['file links'][c]={n for f in fs for n in files.get(f,())}
    hit=lambda S:{n for x in S for n in links.get(x,())}
    res['method links'][c]=hit(s)
    for name,g in(('sem',g_sem),('codegraph',g_cg),('graphify',g_gf)):
        try: E=g(c)
        except Exception as e: err[name+' '+type(e).__name__]+=1; continue
        for d in(1,2): res[f'method links + {name}, {d} step'][c]=hit(reach(s,E,d))
print(len(sample),'changes,',len(truth),'affecting; errors',dict(err)); P=sum(map(len,truth.values()))
print(f"{'':34}flagged right false missed | scenario flags, right of {P}")
for k,r in res.items():
    fl={c for c in r if r[c]}; ok={c for c in fl if c[:7] in truth}
    pr=sum(len(r[c]&truth.get(c[:7],set())) for c in r)
    print(f"{k:34}{len(fl):5}{len(ok):6}{len(fl)-len(ok):6}{len(truth)-len(ok):6} | {sum(len(x) for x in r.values()):5} {pr:4}   missed: {sorted(set(truth)-{c[:7] for c in ok})}")
