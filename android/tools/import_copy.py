"""Import the Astra copy, retaining Android-only strings and referenced legacy keys."""
import pathlib
import re
import xml.etree.ElementTree as E

root = pathlib.Path(__file__).resolve().parents[2]
destination = root / 'android/app/src/main/res/values/strings.xml'

def copy_table(path):
    values = {}
    for line in path.read_text().splitlines():
        cells = [x.strip().strip('`') for x in line.split('|')[1:-1]]
        if len(cells) >= 2 and re.fullmatch('[a-z][a-z0-9_]*', cells[0]) and cells[0] != 'key':
            if cells[0] in values:
                raise ValueError(f'Duplicate copy key: {cells[0]}')
            values[cells[0]] = cells[1]
    return values

astra = copy_table(root / 'docs/ui-astra/copy-ja.md')
legacy = copy_table(root / 'docs/ui/copy-ja.md')
strings = E.parse(destination).getroot()
references = set()
for path in (root / 'android/app/src').rglob('*'):
    if path.is_file() and path.suffix in ('.kt', '.xml') and path != destination:
        text = path.read_text()
        references.update(re.findall(r'R\.string\.([a-z][a-z0-9_]*)|@string/([a-z][a-z0-9_]*)', text))
used = {key for pair in references for key in pair if key}
for element in list(strings):
    key = element.get('name')
    if key in astra or (key in legacy and key not in used):
        strings.remove(element)
for key, value in astra.items():
    attrs = {'name': key}
    if not re.search(r'%\d+\$[sdf]', value):
        attrs['formatted'] = 'false'
    E.SubElement(strings, 'string', attrs).text = value.replace("'", "\\'").replace('"', '\\"')
E.indent(strings)
destination.write_text(E.tostring(strings, encoding='unicode') + '\n')
print(f'Imported {len(astra)} Astra keys; kept Android-only and referenced legacy strings')
