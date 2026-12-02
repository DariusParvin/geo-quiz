"""Build docs/data/countries.json and docs/flags/ from open datasets.

Sources (download into one folder, e.g. dl/):
  dl/rc/mledoze.json  https://raw.githubusercontent.com/mledoze/countries/master/countries.json
  dl/rc/wb.json       https://api.worldbank.org/v2/country/all/indicator/SP.POP.TOTL?format=json&mrnev=1&per_page=400
  dl/rc/v2.json       https://raw.githubusercontent.com/apilayer/restcountries/master/src/main/resources/countriesV2.json
  dl/flags/package/   extracted from https://registry.npmjs.org/flag-icons/-/flag-icons-7.2.3.tgz
Map shapes (docs/data/countries-50m.json) come from https://cdn.jsdelivr.net/npm/world-atlas@2.0.2/countries-50m.json

Usage: python3 scripts/build_data.py dl docs
"""
import json, os, shutil, sys, unicodedata, re

S, OUT = sys.argv[1], sys.argv[2]   # S = download dir, OUT = docs dir
m = json.load(open(os.path.join(S, 'rc/mledoze.json')))
wb = json.load(open(os.path.join(S, 'rc/wb.json')))[1]
v2 = json.load(open(os.path.join(S, 'rc/v2.json')))
flagdir = os.path.join(S, 'flags/package/flags/4x3')

wbpop = {r['countryiso3code']: r['value'] for r in wb if r['value']}
v2pop = {r['alpha2Code']: r.get('population') for r in v2}

EXTRA_SOVEREIGN = {'VA', 'PS', 'XK', 'TW'}
TRANSCONT = {'RU': ['Europe', 'Asia'], 'TR': ['Europe', 'Asia'], 'KZ': ['Europe', 'Asia'],
             'AZ': ['Europe', 'Asia'], 'GE': ['Europe', 'Asia'], 'EG': ['Africa', 'Asia']}
NAME_OVERRIDE = {'TR': 'Turkey', 'CZ': 'Czechia', 'MK': 'North Macedonia', 'VA': 'Vatican City',
                 'CD': 'DR Congo', 'CG': 'Republic of the Congo', 'CI': 'Ivory Coast', 'TL': 'Timor-Leste',
                 'SZ': 'Eswatini', 'CV': 'Cape Verde', 'FM': 'Micronesia', 'PS': 'Palestine', 'MM': 'Myanmar'}
ALT = {
    'US': ['USA', 'US', 'United States of America', 'America'],
    'GB': ['UK', 'Great Britain', 'Britain', 'United Kingdom'],
    'CZ': ['Czech Republic'], 'CI': ["Cote d'Ivoire", 'Côte d’Ivoire'],
    'CD': ['Democratic Republic of the Congo', 'DRC', 'Congo Kinshasa', 'Congo-Kinshasa'],
    'CG': ['Congo', 'Congo Brazzaville', 'Congo-Brazzaville', 'Republic of Congo'],
    'MM': ['Burma'], 'SZ': ['Swaziland'], 'TL': ['East Timor'], 'MK': ['Macedonia'],
    'CV': ['Cabo Verde'], 'VA': ['Vatican', 'Holy See'], 'KP': ['DPRK', 'North Korea'], 'KR': ['South Korea'],
    'AE': ['UAE', 'Emirates'], 'CF': ['CAR'], 'FM': ['Federated States of Micronesia'],
    'BA': ['Bosnia', 'Bosnia-Herzegovina'], 'TT': ['Trinidad'], 'NL': ['Holland'], 'TR': ['Türkiye', 'Turkiye'],
    'PS': ['State of Palestine'], 'LA': ['Lao'], 'RU': ['Russian Federation'], 'ST': ['Sao Tome'],
    'VC': ['Saint Vincent'], 'KN': ['Saint Kitts'], 'AG': ['Antigua'], 'GW': ['Guinea Bissau'],
    'SA': ['Saudi'], 'VN': ['Viet Nam'], 'TW': ['Republic of China'], 'CN': ["People's Republic of China", 'PRC'],
}
CAP_OVERRIDE = {'KZ': ['Astana'], 'MN': ['Ulaanbaatar'], 'BO': ['Sucre', 'La Paz'], 'SZ': ['Mbabane', 'Lobamba'],
                'LK': ['Sri Jayawardenepura Kotte'], 'ZA': ['Pretoria', 'Cape Town', 'Bloemfontein'],
                'BI': ['Gitega'], 'MM': ['Naypyidaw'], 'UA': ['Kyiv'], 'PS': ['Ramallah'], 'NL': ['Amsterdam']}
CAP_ALT = {'US': ['Washington', 'Washington DC'], 'MN': ['Ulan Bator'], 'UA': ['Kiev'], 'LK': ['Kotte'],
           'MM': ['Nay Pyi Taw', 'Naypyitaw'], 'VA': ['Vatican'], 'KZ': ['Nur-Sultan'], 'GT': ['Guatemala'],
           'MX': ['Mexico'], 'PA': ['Panama'], 'KW': ['Kuwait'], 'SG': ['Singapore City'], 'DJ': ['Djibouti'],
           'IN': ['Delhi'], 'CV': ['Praia'], 'TR': ['Angora'], 'ST': ['Sao Tome'], 'CI': ['Yamoussoukro']}
EXCLUDE = {'AQ', 'BV', 'HM', 'TF', 'GS', 'UM', 'IO'}

def is_code(s):
    return len(s) <= 3 and s.isupper() and s.isalpha()

out = []
for c in m:
    code = c['cca2']
    if code in EXCLUDE or c['region'] == 'Antarctic':
        continue
    if not os.path.exists(os.path.join(flagdir, code.lower() + '.svg')):
        print('no flag', code, file=sys.stderr); continue
    sovereign = bool(c.get('unMember')) or code in EXTRA_SOVEREIGN
    pop = wbpop.get(c['cca3']) or (wbpop.get('XKX') if code == 'XK' else None) or v2pop.get(code)
    if not pop:
        print('no pop', code, c['name']['common'], file=sys.stderr)
        pop = 0
    if not sovereign and pop < 1000:
        continue
    reg, sub = c['region'], c.get('subregion', '')
    if reg == 'Americas':
        cont = ['South America' if sub == 'South America' else 'North America']
    else:
        cont = [reg]
    cont = TRANSCONT.get(code, cont)
    name = NAME_OVERRIDE.get(code, c['name']['common'])
    names = [name, c['name']['common'], c['name']['official']] + [a for a in c.get('altSpellings', []) if not is_code(a)] + ALT.get(code, [])
    caps = CAP_OVERRIDE.get(code, c.get('capital') or [])
    out.append({
        'code': code, 'ccn3': c.get('ccn3', ''), 'name': name,
        'names': list(dict.fromkeys(names)),
        'capital': caps, 'capitalNames': list(dict.fromkeys(caps + CAP_ALT.get(code, []))),
        'continents': cont, 'sub': sub, 'population': int(pop), 'sovereign': sovereign,
        'latlng': c.get('latlng', [0, 0]), 'area': c.get('area', 0),
    })

# ---- detect alternate names that collide between countries (normalised like the app does)
def norm(s):
    s = unicodedata.normalize('NFD', s)
    s = ''.join(ch for ch in s if unicodedata.category(ch) != 'Mn').lower()
    s = s.replace('&', ' and ')
    s = re.sub(r"[’'`.]", '', s)
    s = re.sub(r'[^a-z0-9]+', ' ', s).strip()
    s = re.sub(r'\bst\b', 'saint', s)
    s = re.sub(r'^the ', '', s)
    return s

owners = {}
for c in out:
    for n in c['names']:
        owners.setdefault(norm(n), set()).add(c['code'])
for k, v in owners.items():
    if len(v) > 1:
        print('collision', repr(k), sorted(v), file=sys.stderr)
        for c in out:   # drop ambiguous alternates, but never a country's own display name
            if c['code'] in v and norm(c['name']) != k:
                c['names'] = [n for n in c['names'] if norm(n) != k]

out.sort(key=lambda c: c['name'])
os.makedirs(os.path.join(OUT, 'data'), exist_ok=True)
os.makedirs(os.path.join(OUT, 'flags'), exist_ok=True)
json.dump(out, open(os.path.join(OUT, 'data/countries.json'), 'w'), ensure_ascii=False, separators=(',', ':'))
for c in out:
    shutil.copy(os.path.join(flagdir, c['code'].lower() + '.svg'), os.path.join(OUT, 'flags', c['code'].lower() + '.svg'))
sov = [c for c in out if c['sovereign']]
print('total', len(out), 'sovereign', len(sov), file=sys.stderr)
for t in [0, 1e6, 5e6, 1e7, 2.5e7, 5e7, 1e8]:
    print('pop >=', int(t), sum(1 for c in sov if c['population'] >= t), file=sys.stderr)
print('no capital (sovereign):', [c['code'] for c in sov if not c['capital']], file=sys.stderr)
