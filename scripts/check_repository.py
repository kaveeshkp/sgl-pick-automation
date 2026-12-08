"""Check Git-index content without printing credentials or matching source lines."""
from pathlib import Path
import re
import subprocess
import sys

ROOT = Path(__file__).resolve().parents[1]
paths = subprocess.check_output(['git', 'ls-files', '-z'], cwd=ROOT).decode().split('\0')
issues = []
patterns = [
    re.compile(rb'-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----'),
    re.compile(rb'\b(?:ghp_|github_pat_)[A-Za-z0-9_]{20,}'),
    re.compile(rb'\bsk_(?:live|test)_[A-Za-z0-9]{20,}'),
    re.compile(rb'\bAKIA[A-Z0-9]{16}\b'),
]
for name in filter(None, paths):
    path = Path(name)
    if (path.name.startswith('.env') and path.name != '.env.example') or path.suffix.lower() in {'.xlsx','.xlsm','.xls','.csv','.sqlite3','.db','.pem','.key','.mp4','.mp3'} or any(part in {'data','private','node_modules','.wrangler','artifacts','output','tmp'} for part in path.parts):
        issues.append(f'Private/generated file is tracked: {name}')
        continue
    # Scan staged content, not a possibly different working-tree copy.
    content = subprocess.check_output(['git', 'show', f':{name}'], cwd=ROOT)
    if any(pattern.search(content) for pattern in patterns):
        issues.append(f'Possible credential in: {name}')

if issues:
    print('\n'.join(issues))
    sys.exit(1)
print(f'Repository check passed: {len(list(filter(None, paths)))} indexed files; no prohibited files or recognized credential patterns.')
print('This pattern check does not replace reviewing the staged diff before pushing.')
