"""A small, deterministic fictional investigation. No workplace data or network."""
from datetime import datetime, timezone
import io
import json
from pathlib import Path
import sys
import zlib

TITLES = ['Wake delay','Queue saturation','Clock offset','Thumbnail refresh','Missing sync',
          'Outdated cache','Stalled export','Lost filter','Retry loop','Slow lookup']
PLACES = ['Canal','Estuary','Lane','North','South','Pier','Stone','Hill','Orchard','Valley']
MONTHS = [('July',31),('August',31),('September',30),('October',31),('November',30),('December',15)]


def case_name(index):
    return f'Cases/{index+1:03} {TITLES[index%10]} - {PLACES[index//10]}'


def journal():
    out = io.BytesIO()

    def add(item):
        out.write(json.dumps(item, ensure_ascii=False, separators=(',',':')).encode('utf8')+b'\n')

    add({'format':'brane.markdown.v1'})
    count = 0
    for rev,(name,last) in enumerate(MONTHS,1):
        observed = int(datetime(2026,rev+6,last,15,tzinfo=timezone.utc).timestamp())

        def emit(identity, path, body):
            nonlocal count
            count += 1
            add(dict(revision=rev, observed=observed, id=identity, path=path+'.md', body=body))

        if rev==1:
            for i in range(100):
                emit(i+1,case_name(i),f'# {TITLES[i%10]} · {PLACES[i//10]}\n\n'
                     f'#case #area/{PLACES[i//10].lower()}\n\n'
                     'Group reports here while the explanation is under review. '
                     'A shared symptom may have more than one cause.\n')

        def featured(ticket,group,summary,details,status):
            label=f'Tickets/TS-{ticket:04}'
            baseline=['','After wake, the list takes forty seconds to update.',
                      'The queue counter stays unchanged after resuming.'][ticket]
            emit(100+ticket,label,f'# {summary}\n\n{baseline}\n\n'
                 f'Observed 2026-07-02 · review in {name}\n'
                 f'#ticket #pair #state/{status}\n\n'
                 f'{details}\n\nWorking classification · [[{case_name(group)}]]\n')

        if rev==1:
            featured(1,0,'Late refresh','One report mentions waking the device. Verify on another station.','open')
            featured(2,0,'Stale counter','The delay resembles a wake issue. This is a provisional grouping.','open')
        elif rev==3:
            featured(1,0,'Late refresh','A control machine is still needed. Keep the first classification provisional.','open')
        elif rev==4:
            featured(1,1,'Late refresh','The delay also occurs on a station that never slept. The queue grew to 460 pending actions.','review')
        elif rev==5:
            featured(2,1,'Stale counter','A second station reproduces the counter delay during a backlog. Reclassify for review.','review')
        elif rev==6:
            featured(1,1,'Late refresh','A shorter queue removed the delay in one controlled test. Replication is pending.','review')
            featured(2,1,'Stale counter','A repeat test found the same timing pattern. Keep the relationship open to challenge.','review')

        for i in range(max(3,(rev-1)*1000+1),rev*1000+1):
            k=(i-1)%100
            issue=TITLES[k%10]
            location=PLACES[k//10]
            day=1+(i*7)%last
            state='open' if i%4==0 else 'closed'
            summary=['Seen during a repeat test.','Observed during the first check.',
                     'Reported by the afternoon shift.','Reproduced on a spare station.',
                     'The next run completed normally.'][i%5]
            emit(100+i,f'Tickets/TS-{i:04}',f'# {issue} · {location} · TS-{i:04}\n\n'
                 f'Observed 2026-{rev+6:02}-{day:02}\n#ticket #state/{state} #area/{location.lower()}\n\n'
                 f'{summary}\n\nWorking classification · [[{case_name(k)}]]\n')
    add(dict(events=count, crc32=f'{zlib.crc32(out.getvalue()):08x}'))
    return out.getvalue()


if __name__ == '__main__':
    if len(sys.argv)!=2:
        sys.exit('Usage: python3 cases.py NEW.jsonl')
    with Path(sys.argv[1]).open('xb') as output:
        output.write(journal())
