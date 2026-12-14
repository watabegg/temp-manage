"""Import UI team's Android-ready copy without changing docs/ui."""
import pathlib,re,xml.etree.ElementTree as E
root=pathlib.Path(__file__).resolve().parents[2]
destination=root/'android/app/src/main/res/values/strings.xml'
strings=E.parse(destination).getroot() if destination.exists() else E.Element('resources')
seen=set()
for line in (root/'docs/ui/copy-ja.md').read_text().splitlines():
 cells=[x.strip().strip('`') for x in line.split('|')[1:-1]]
 if len(cells)<2 or not re.fullmatch('[a-z][a-z0-9_]*',cells[0]) or cells[0] in seen or cells[0]=='key':continue
 key,value=cells[:2];seen.add(key)
 attrs={'name':key}
 if not re.search(r'%\d+\$[sdf]',value):attrs['formatted']='false'
 old=strings.find("string[@name='"+key+"']")
 if old is not None:strings.remove(old)
 e=E.SubElement(strings,'string',attrs);e.text=value.replace("'","\\'").replace('"','\\"')
E.indent(strings)
destination.write_text(E.tostring(strings,encoding='unicode')+'\n')
print('Imported',len(seen),'copy keys')
