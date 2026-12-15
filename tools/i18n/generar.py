"""Genera i18n.js (traducciones de la web) a partir de textos_*.py y lo enlaza en todas las páginas.
Uso: python3 tools/i18n/generar.py   (desde la raíz del repositorio)
Para cambiar una traducción: edita textos_*.py y vuelve a ejecutar este script."""
import json, re, glob, os, sys, importlib.util
from html.parser import HTMLParser

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
EN_ES, ES_EN = {}, {
    "← Noticias": "← News",
}
for f in sorted(glob.glob(os.path.join(os.path.dirname(__file__), 'textos_*.py'))):
    spec = importlib.util.spec_from_file_location('t', f); m = importlib.util.module_from_spec(spec); spec.loader.exec_module(m)
    EN_ES.update(m.EN_ES); ES_EN.update(getattr(m, 'ES_EN', {}))
norm = lambda s: re.sub(r'\s+', ' ', s.replace('​', '')).strip()
EN_ES = {norm(k): v for k, v in EN_ES.items()}; ES_EN = {norm(k): v for k, v in ES_EN.items()}

js = open(os.path.join(os.path.dirname(__file__), 'i18n.plantilla.js'), encoding='utf-8').read()
js = js.replace('/*EN_ES*/{}', json.dumps(EN_ES, ensure_ascii=False, indent=0)).replace('/*ES_EN*/{}', json.dumps(ES_EN, ensure_ascii=False, indent=0))
open(os.path.join(ROOT, 'i18n.js'), 'w', encoding='utf-8').write(js)

PAGES = [p for p in glob.glob(os.path.join(ROOT, '*.html')) if not p.endswith('index-nuevo.html')]
# El número de versión (?v=…) cambia cuando cambian las traducciones: así el navegador no usa una copia vieja.
import hashlib
ver = hashlib.sha1(js.encode()).hexdigest()[:8]
TAG = f'<script src="i18n.js?v={ver}"></script>'
for p in PAGES:
    h = open(p, encoding='utf-8').read()
    h2 = re.sub(r'<script src="i18n\.js(\?v=\w+)?"></script>', TAG, h)
    if TAG not in h2:
        h2 = re.sub(r'(<meta charset="[^"]*"\s*/?>)', r'\1\n  ' + TAG, h2, count=1, flags=re.I)
        if TAG not in h2: h2 = h2.replace('<head>', '<head>\n  ' + TAG, 1)
    if h2 != h: open(p, 'w', encoding='utf-8').write(h2)

# Comprobar qué textos visibles se quedan sin traducir
class P(HTMLParser):
    def __init__(s): super().__init__(); s.skip = 0; s.out = []
    def handle_starttag(s, t, a):
        if t in ('script', 'style', 'noscript'): s.skip += 1
        for k, v in a:
            if k in ('placeholder', 'title', 'aria-label') and v: s.out.append(v)
    def handle_endtag(s, t):
        if t in ('script', 'style', 'noscript'): s.skip -= 1
    def handle_data(s, d):
        if not s.skip: s.out.append(d)
falta = set()
for p in PAGES:
    if os.path.basename(p).startswith('noticia'): continue
    x = P(); x.feed(open(p, encoding='utf-8').read())
    for s in x.out:
        k = norm(s)
        if k and re.search('[a-z]{3}', k) and k not in EN_ES and k not in ES_EN and '@' not in k and not k.startswith('http'):
            falta.add((os.path.basename(p), k))
print(f'i18n.js: {len(EN_ES)} textos EN→ES, {len(ES_EN)} ES→EN')
for f, k in sorted(falta): print('  sin traducir:', f, '|', k[:100])
