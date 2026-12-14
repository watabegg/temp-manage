"""Fill missing Carbon keys while retaining the shorter approved Android copy."""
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

carbon = copy_table(root / 'docs/ui-carbon/states.md')
existing = {element.get('name'): element for element in E.parse(destination).getroot()}
used = set()
for path in (root / 'android/app/src').rglob('*'):
    if path.is_file() and path.suffix in ('.kt', '.xml') and path != destination:
        for pair in re.findall(r'R\.string\.([a-z][a-z0-9_]*)|@string/([a-z][a-z0-9_]*)', path.read_text()):
            used.update(filter(None, pair))
strings = E.Element('resources')
for key, value in carbon.items():
    if key in existing:
        strings.append(existing[key])
        continue
    attrs = {'name': key}
    if not re.search(r'%\d+\$[sdf]', value):
        attrs['formatted'] = 'false'
    E.SubElement(strings, 'string', attrs).text = value.replace("'", "\\'").replace('"', '\\"')
strings.append(E.Comment(' Android-specific controls and diagnostics absent from the Carbon table. '))
for element in E.parse(destination).getroot():
    if element.get('name') in used - carbon.keys():
        strings.append(element)
E.indent(strings)
destination.write_text(E.tostring(strings, encoding='unicode') + '\n')
print(f'Imported {len(carbon)} Carbon keys; retained {len(strings) - len(carbon) - 1} referenced Android-specific strings')
