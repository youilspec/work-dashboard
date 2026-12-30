# Supabase 화면에 붙여 넣는 한 파일 버전(dist/)을 다시 만듭니다: python3 tools_build_dist.py
import re
core = open('supabase/functions/_shared/core.ts').read().replace('export ', '')
env = '\n'.join(l for l in open('supabase/functions/_shared/env.ts').read().split('\n') if not re.match(r"import .*from '\.\.?/", l)).replace('export ', '')
head, rest = env.split('\n', 1)
for n in ['cafe24-auth', 'cafe24-sync']:
    idx = '\n'.join(l for l in open(f'supabase/functions/{n}/index.ts').read().split('\n') if not re.match(r"import .*from '\.\.?/", l))
    open(f'dist/{n}.ts', 'w').write(f"// {n}: Supabase 화면에 그대로 붙여 넣는 한 파일 버전입니다. 원본은 supabase/functions 폴더에 있습니다.\n{head}\n{core}\n{rest}\n{idx}")
