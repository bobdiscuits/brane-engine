"""Write an offline walkthrough from the two featured tickets in the synthetic archive."""
import argparse
import base64
import hashlib
import json
from pathlib import Path
import sys
from tempfile import TemporaryDirectory

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parents[1] / 'archive'))
from cases import journal
from test_cases import observe


def render(binary):
    if not __debug__:
        raise RuntimeError("Run without -O so the archive checks remain enabled")
    with TemporaryDirectory() as folder:
        work = Path(folder).resolve()
        fixture = work / 'Cases.jsonl'
        fixture.write_bytes(journal())
        data = observe(binary.resolve(), fixture, work)
    template = (HERE/'index.html').read_text(encoding='utf-8')
    raw = json.dumps(data, ensure_ascii=True, separators=(',', ':')).replace('<', r'\u003c')
    assert template.count('__OBSERVATIONS__') == template.count('__DIGEST__') == 1
    page = template.replace('__OBSERVATIONS__', raw)
    assert page.count('<script>') == page.count('</script>') == 1
    script = page.split('<script>')[1].split('</script>')[0].encode()
    digest = base64.b64encode(hashlib.sha256(script).digest()).decode()
    return page.replace('__DIGEST__', digest).encode()


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('store', type=Path, help='trusted brane-store executable')
    parser.add_argument('output', type=Path, help='new HTML file')
    args = parser.parse_args()
    body = render(args.store)
    with args.output.open('xb') as page:
        page.write(body)
    print(hashlib.sha256(body).hexdigest(), args.output.name)
