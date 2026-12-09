"""Evaluate a cached Chinese BERT as a dense baseline, with no model download."""
import argparse
import importlib.metadata
import json
from pathlib import Path

import torch
from torch.nn import functional as F
from transformers import AutoModel, AutoTokenizer

from run_lab import HERE, embedding_baseline, load


def encode(model, tokenizer, texts):
    inputs=tokenizer(texts,padding=True,truncation=True,max_length=96,return_tensors='pt')
    with torch.inference_mode():
        hidden=model(**inputs).last_hidden_state
        mask=inputs['attention_mask'].unsqueeze(2)
        pooled=(hidden*mask).sum(1)/mask.sum(1)
        return F.normalize(pooled,dim=1)


def metrics(rows):
    ranks=[r['rank'] for r in rows]
    return {
        'n':len(ranks),'hit_at_1':ranks.count(1),'hit_at_3':sum(r is not None and r<=3 for r in ranks),
        'mrr':round(sum(1/r for r in ranks if r)/len(ranks),4),
        'rows':rows,
    }


def main():
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument('--model-dir',type=Path,required=True,help='Local bert-base-chinese snapshot')
    p.add_argument('--out',type=Path,default=HERE/'dense_results.json')
    args=p.parse_args()
    torch.set_num_threads(2)
    tokenizer=AutoTokenizer.from_pretrained(args.model_dir,local_files_only=True)
    model=AutoModel.from_pretrained(args.model_dir,local_files_only=True).eval()
    data=load()
    cases=json.loads((HERE/'optimization_cases.json').read_text('utf-8'))
    doc_ids=list(data['terminology'])
    matrix=encode(model,tokenizer,list(data['terminology'].values()))
    results={}
    for split,queries in [('diagnostic',data['term_queries']),('validation',cases['term_validation'])]:
        q_vectors=encode(model,tokenizer,[q['query'] for q in queries])
        similarities=(q_vectors @ matrix.T).tolist()
        sparse=embedding_baseline(data,queries)['aliases']['rows']
        dense_rows=[]
        mixed_rows=[]
        for question,score_row,anchor in zip(queries,similarities,sparse):
            dense=sorted(zip(doc_ids,score_row),key=lambda x:(-x[1],x[0]))
            fused={}
            for ranking in (anchor['ranking'],dense):
                for rank,(doc_id,_) in enumerate(ranking,1):
                    fused[doc_id]=fused.get(doc_id,0)+1/(60+rank)
            hybrid=sorted(fused.items(),key=lambda x:(-x[1],x[0]))
            for series,ranking in [(dense_rows,dense),(mixed_rows,hybrid)]:
                rank=next((r for r,(key,_) in enumerate(ranking,1) if key==question['gold']),None)
                series.append(question | {'rank':rank,'ranking':[[a,round(s,8)] for a,s in ranking]})
        results[split]={'dense':metrics(dense_rows),'fusion':metrics(mixed_rows)}
    run={'model':'google-bert/bert-base-chinese','snapshot':args.model_dir.name,
         'pooling':'attention-mask mean followed by L2 normalization, including special tokens',
         'device':'CPU','torch':torch.__version__,'transformers':importlib.metadata.version('transformers'),
         'results':results}
    args.out.write_text(json.dumps(run,ensure_ascii=False,indent=2)+'\n',encoding='utf-8')
    print(args.out)


if __name__=='__main__':
    main()
