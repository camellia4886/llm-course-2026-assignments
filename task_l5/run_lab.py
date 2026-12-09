"""Replay the independent L5 fixture and write the complete evidence to JSON."""
import argparse
from collections import Counter
from dataclasses import dataclass, replace
import json
import math
from pathlib import Path
import platform
import re

HERE = Path(__file__).resolve().parent


@dataclass(frozen=True)
class Request:
    incident: str = '2026-08-20'
    as_of: str = '2026-08-24'
    role: str = 'reviewer'


def load():
    return json.loads((HERE / 'fixtures.json').read_text(encoding='utf-8'))


def tokens(text):
    parts = re.findall(r'[a-z0-9]+|[\u4e00-\u9fff]+', text.lower())
    for part in parts:
        if part[0].isascii():
            yield part
        else:
            yield from (part[i:i+2] for i in range(len(part)-1))


def sparse(text):
    return Counter(tokens(text))


def score(query, document):
    return sum(n * document[word] for word, n in query.items())


def eligible(row, req):
    return (
        row['region'] == 'north'
        and req.role in row['roles']
        and row['posted'] <= req.as_of
        and row['kind'] in ('formal', 'reference')
    )


def evaluate(ids, doc_by_id, req, corrupt_scope=False):
    sources = set(ids)
    if req.role != 'reviewer':
        return {'status': 'refer_to_reviewer'}
    base = {'C-240', 'W-LW-v2', 'W-LW-v1', 'P-MX72-r3', 'S-LW-819'}
    required = sorted(base - sources)
    if required:
        return {'status': 'missing_required_evidence', 'missing': required}
    if 'REG-C240' not in sources:
        return {'status': 'registry_unconfirmed'}
    registry = doc_by_id['REG-C240']['fields']
    required = sorted(set(registry['required']) - sources)
    if required:
        return {'status': 'missing_required_evidence', 'missing': required}
    contract = doc_by_id['C-240']['fields']
    transition = doc_by_id['W-LW-v2']['fields']
    if not (contract['signed'] < transition['threshold'] and contract['effective'] <= req.incident):
        return {'status': 'unsupported_contract_scope'}
    work = doc_by_id['S-LW-819']['fields']
    manual = doc_by_id['P-MX72-r3']['fields']
    clause = doc_by_id['C-240-A1']['fields']
    baseline = doc_by_id['W-LW-v1']['fields']
    condition = (
        work['incident'] == req.incident
        and work['incident'] >= clause['effective']
        and work['device'] == clause['device']
        and manual[work['fault']] == clause['class']
        and work['out_of_warranty']
    )
    charges = {}
    for item in ('parts', 'labor'):
        overridden = condition and (item in clause['covers'] or corrupt_scope)
        charges[item] = {
            'payer': clause['payer'] if overridden else baseline['payer'],
            'amount': work[item],
            'sources': ['S-LW-819#charges', 'C-240-A1#3', 'P-MX72-r3#fault']
                       if overridden else ['S-LW-819#charges', 'W-LW-v1#4'],
        }
    return {
        'status': 'answered', 'executor': baseline['executor'],
        'executor_sources': ['C-240#7', 'W-LW-v2#2', 'W-LW-v1#4'],
        'charges': charges,
    }


def pipeline(docs, req, omit_search=(), omit_pack=(), corrupt_scope=False, route='fixed'):
    if req.incident != Request().incident:
        docs = [
            row | {'text': row['text'].replace(row['fields']['incident'],req.incident),
                   'fields': row['fields'] | {'incident': req.incident}}
            if row['id']=='S-LW-819' else row for row in docs
        ]
    ids = {row['id']: row for row in docs}
    raw_query = 'C-240 MX-72 F17 维修 费用 零件 工时 过保 补充 协议 责任'
    query = sparse(raw_query)
    candidates = sorted(
        ((row['id'], score(query, sparse(row['text']))) for row in docs
         if eligible(row, req) and row['id'] not in omit_search),
        key=lambda it: (-it[1], it[0]),
    )
    if route == 'closed':
        retrieved = []
    elif route in {'full', 'ideal'}:
        retrieved = candidates if route == 'full' else [x for x in candidates if ids[x[0]]['kind'] == 'formal']
    else:
        retrieved = candidates[:5] if route in {'top5', 'expand'} else candidates[:8]
        if route == 'expand':
            context_ids = {k for k,_ in retrieved}
            # An authorized lookup uses contract identifier and source type.
            for key in ['C-240','W-LW-v1','W-LW-v2','P-MX72-r3','S-LW-819','REG-C240','C-240-A1']:
                if key not in context_ids:
                    retrieved.extend(item for item in candidates if item[0] == key)
    packed = [key for key,_ in retrieved if ids[key]['kind'] == 'formal' and key not in omit_pack]
    dropped = [
        [key, '组包故障注入' if key in omit_pack else '仅供参考']
        for key,_ in retrieved if key not in packed
    ]
    return {
        'request': req.__dict__, 'route': route, 'query': raw_query,
        'index_ids': list(ids), 'query_exclusions': list(omit_search),
        'candidates': retrieved, 'pack_ids': packed, 'dropped': dropped,
        'query_rounds': 0 if route in {'closed','full','ideal'} else (2 if route == 'expand' else 1),
        'pack_chars': sum(len(ids[key]['text']) for key in packed),
        'evidence': {key:ids[key] for key in packed},
        'answer': evaluate(packed, ids, req, corrupt_scope),
    }


def c240(data):
    docs = data['contract_docs']
    req = Request()
    scenarios = {
        'normal': pipeline(docs, req),
        'search_fault': pipeline(docs, req, omit_search=('C-240-A1',)),
        'assembly_fault': pipeline(docs, req, omit_pack=('C-240-A1',)),
        'historical': pipeline(docs, replace(req, as_of='2026-08-21')),
        'frontline': pipeline(docs, replace(req, role='frontline')),
        'date_before': pipeline(docs, replace(req, incident='2026-08-14')),
        'date_boundary': pipeline(docs, replace(req, incident='2026-08-15')),
        'scope_fault': pipeline(docs, req, corrupt_scope=True),
    }
    expected = {
        'normal': ('answered','集团','客户'), 'search_fault': ('missing_required_evidence',None,None),
        'assembly_fault': ('missing_required_evidence',None,None), 'historical': ('registry_unconfirmed',None,None),
        'frontline': ('refer_to_reviewer',None,None), 'date_before': ('answered','客户','客户'),
        'date_boundary': ('answered','集团','客户'), 'scope_fault': ('answered','集团','集团'),
    }
    for k, case in scenarios.items():
        ans = case['answer']
        got = (ans['status'], *[ans.get('charges',{}).get(p,{}).get('payer') for p in ['parts','labor']])
        assert got == expected[k], (k, got)
        if ans['status']=='answered':
            assert ans['executor']=='集团授权维修点' and sum(x['amount'] for x in ans['charges'].values()) == 6000
    assert scenarios['normal']['candidates'] == scenarios['assembly_fault']['candidates']
    assert 'C-240-A1' in scenarios['normal']['pack_ids']
    assert 'C-240-A1' not in [x for x,_ in scenarios['search_fault']['candidates']]
    assert scenarios['search_fault']['answer'] == scenarios['assembly_fault']['answer']
    routes = {r:pipeline(docs,req,route=r) for r in ['closed','full','top5','expand','ideal']}
    return {'scenarios':scenarios,'routes':routes}


def embedding_baseline(data):
    docs = data['terminology']
    glossary = data['aliases']
    freq = Counter(w for val in docs.values() for w in set(tokens(val)))
    idf = {w:1+math.log((1+len(docs))/(1+n)) for w,n in freq.items()}
    def weights(text):
        return {w:n*idf.get(w,0) for w,n in sparse(text).items() if w in idf}
    def sim(left,right):
        dot=sum(v*right.get(k,0) for k,v in left.items())
        norms=math.sqrt(sum(v*v for v in left.values())*sum(v*v for v in right.values()))
        return dot/norms if norms else 0.0
    index={k:weights(v) for k,v in docs.items()}
    results={}
    for name in ('lexical','aliases'):
        rows=[]
        for question in data['term_queries']:
            query=question['query']
            added=[]
            if name=='aliases':
                for trigger,terms in glossary.items():
                    if re.search(r'(?<![a-z0-9])'+re.escape(trigger)+r'(?![a-z0-9])',query.lower()):
                        added.extend(terms)
            weighted=weights(query+' '+' '.join(added))
            ranking=sorted(((i,sim(weighted,v)) for i,v in index.items()),key=lambda x:(-x[1],x[0]))
            ranking=[(i,round(s,6)) for i,s in ranking if s>0]
            rank=next((i for i,(key,_) in enumerate(ranking,1) if key==question['gold']),None)
            rows.append(question | {'expanded':added,'rank':rank,'ranking':ranking})
        results[name]={'rows':rows,'n':len(rows),'hit_at_1':sum(z['rank']==1 for z in rows),
                       'hit_at_3':sum(z['rank'] is not None and z['rank']<=3 for z in rows),
                       'mrr':round(sum(1/z['rank'] for z in rows if z['rank'])/len(rows),4)}
    return results


def high_risk(data):
    documents=data['routing_docs']
    output={}
    for mode in ('single','always_two','adaptive'):
        rows=[]
        for item in data['routing_cases']:
            root=documents[item['start']]
            valid=lambda entry: entry['formal'] and entry['version']==item['version']
            acquired=[item['start']]
            present=set(root['fields']) if valid(root) else set()
            gaps=set(item['needs'])-present
            if mode=='always_two' or (mode=='adaptive' and gaps):
                for k in (root.get('next'),):
                    if k in documents:
                        acquired.append(k)
                        if valid(documents[k]):
                            present.update(documents[k]['fields'])
            gaps_end=set(item['needs'])-present
            result='answered' if not gaps_end else 'abstain'
            expected='answered' if item['answerable'] else 'abstain'
            rows.append({'id':item['id'],'route':mode,'documents':acquired,
                         'calls':1+int(mode=='always_two' or (mode=='adaptive' and bool(gaps))),
                         'first_gaps':sorted(gaps),'final_gaps':sorted(gaps_end),
                         'result':result,'expected':expected,'pass':result==expected})
        output[mode]={'rows':rows,'passed':sum(x['pass'] for x in rows),'n':len(rows),
                      'retrieval_calls':sum(x['calls'] for x in rows)}
    return output


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--out',type=Path,default=HERE/'results.json')
    args=parser.parse_args()
    cases=load()
    result={'environment':{'python':platform.python_version(),'platform':platform.system(),
                           'dependencies':'Python standard library','model_calls':0},
            'c240':c240(cases),'term_retrieval':embedding_baseline(cases),'routing':high_risk(cases)}
    args.out.parent.mkdir(parents=True,exist_ok=True)
    args.out.write_text(json.dumps(result,ensure_ascii=False,indent=2)+'\n',encoding='utf-8')
    print(args.out)

if __name__=='__main__':
    main()
