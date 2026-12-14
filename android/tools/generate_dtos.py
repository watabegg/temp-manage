"""Generate Kotlin wire types from the read-only contract. Run from any directory."""
import json, pathlib, re, hashlib
root = pathlib.Path(__file__).resolve().parents[2]
schemas = {p.name: json.loads(p.read_text()) for p in sorted((root/'contracts/schemas').glob('*.json'))}
def pascal(s): return ''.join(x[:1].upper()+x[1:] for x in re.split(r'[-_]',s))
names = {}
for f,s in schemas.items():
 base=pascal(f[:-5]); names[(f,'')]=base
 for k in s.get('$defs',{}): names[(f,k)]=base+pascal(k)
output=[]; emitted=set()
def typ(v,name,f):
 if '$ref' in v:
  parts=v['$ref'].split('#/$defs/'); target=parts[0] or f; key=parts[1] if len(parts)>1 else ''
  return 'dev.roomclimate.data.'+names[(target,key)]
 if 'anyOf' in v:
  nonnull=[x for x in v['anyOf'] if x.get('type')!='null']
  assert len(nonnull)==1
  return typ(nonnull[0],name,f)+'?'
 if 'enum' in v and v.get('type')=='string':
  if name not in emitted:
   emitted.add(name); output.append('@Serializable\nenum class '+name+' { '+', '.join('`'+str(x)+'`' for x in v['enum'])+' }\n')
  return name
 if v.get('type')=='object' or 'oneOf' in v:
  emit(v,name,f); return name
 if v.get('type')=='array': return 'List<'+typ(v['items'],name+'Item',f)+'>'
 return {'string':'String','integer':'Long','number':'Double','boolean':'Boolean'}.get(v.get('type'),'String')
def checks(v,expr,f):
 if '$ref' in v:
  parts=v['$ref'].split('#/$defs/');target=parts[0] or f;key=parts[1] if len(parts)>1 else ''
  schema=schemas[target] if not key else schemas[target]['$defs'][key]
  return checks(schema,expr,target)
 if 'anyOf' in v:
  inside=checks(next(x for x in v['anyOf'] if x.get('type')!='null'),expr,f)
  return ['if ('+expr+' != null) { '+'; '.join(inside)+' }'] if inside else []
 if v.get('type') in ('object',):return []
 result=[];t=v.get('type')
 def require(expression):result.append('require('+expression+')')
 if t=='number':require(expr+'.isFinite()')
 if t in ('number','integer'):
  suffix='L' if t=='integer' else ''
  if 'minimum' in v:require(expr+' >= '+str(v['minimum'])+suffix)
  if 'maximum' in v:require(expr+' <= '+str(v['maximum'])+suffix)
  if "multipleOf" in v:require("java.math.BigDecimal.valueOf("+expr+").remainder(java.math.BigDecimal.valueOf("+str(v["multipleOf"])+")).signum() == 0")
  if 'enum' in v:require(expr+' in setOf('+', '.join(str(x)+suffix for x in v['enum'])+')')
 if t=='string' and 'enum' not in v:
  if 'minLength' in v:require(expr+'.length >= '+str(v['minLength']))
  if 'maxLength' in v:require(expr+'.length <= '+str(v['maxLength']))
  if 'pattern' in v:
   pattern=json.dumps(v['pattern']).replace('$','\\$')
   require('Regex('+pattern+').matches('+expr+')')
  if v.get('format')=='date-time':result.append('java.time.Instant.parse('+expr+')')
  if v.get('format')=='date':result.append('java.time.LocalDate.parse('+expr+')')
 if t=='array':
  if 'maxItems' in v:require(expr+'.size <= '+str(v['maxItems']))
  if 'minItems' in v:require(expr+'.size >= '+str(v['minItems']))
  sub=checks(v['items'],'item',f)
  if sub:result.append(expr+'.forEach { item -> '+'; '.join(sub)+' }')
 return result

def initializer(v,f,name):
 result=[]
 for k,x in v.get('properties',{}).items():
  if k not in v.get('required',[]) and 'anyOf' not in x:x={'anyOf':[x,{'type':'null'}]}
  result.extend(checks(x,k,f))
 if name.endswith('Aggregate'):
  result.append('if(count == 0L) require(min == null && max == null && avg == null && gap) else require(min != null && max != null && avg != null && min <= avg && avg <= max)')
 if name=='SettingsBand':result.append('require(minC < maxC)')
 if name=='PresencePermission':result.append('if(allowed) require(basis != null && expiresAt != null && evidenceEventId != null) else require(basis == null && expiresAt == null && evidenceEventId == null)')
 if name=='SessionState':result.append('if(!paused) require(pausedUntil == null)')
 if name=='SettingsValuesSleep':result.append('require(start != end)')
 return ' { init { '+'; '.join(result)+' } }' if result else ''

def emit(v,name,f):
 if name in emitted:return
 emitted.add(name)
 if 'oneOf' in v:
  variants=v['oneOf']; disc=next(k for k,x in variants[0]['properties'].items() if len(x.get('enum',[]))==1)
  out='@Serializable\n@JsonClassDiscriminator("'+disc+'")\nsealed class '+name+' {\n'
  for variant in variants:
   tag=variant['properties'][disc]['enum'][0]
   fields=[]
   for k,x in variant['properties'].items():
    if k==disc:continue
    t=typ(x,name+pascal(tag)+pascal(k),f); default=''
    if k not in variant['required']:t=t.rstrip('?')+'?'; default=' = null'
    fields.append('val '+k+': '+t+default)
   out+='    @Serializable @SerialName("'+tag+'")\n    data class '+pascal(tag)+'('+', '.join(fields)+') : '+name+'()'+initializer({**variant,'properties':{k:x for k,x in variant['properties'].items() if k!=disc}},f,name+pascal(tag))+'\n'
  output.append(out+'}\n');return
 if v.get('type')=='object':
  fields=[]
  for k,x in v['properties'].items():
   t=typ(x,name+pascal(k),f); default=''
   if k not in v.get('required',[]):t=t.rstrip('?')+'?';default=' = null'
   fields.append('    val '+k+': '+t+default)
  output.append(('@Serializable(with = '+name+'Codec::class)' if name in ('FeedbackRequest','ExportFeedbackRecord') else '@Serializable')+'\ndata class '+name+'(\n'+',\n'.join(fields)+'\n)'+initializer(v,f,name)+'\n');return
 emitted.remove(name)
 t=typ(v,name,f)
 if name!=t:emitted.add(name);output.append('typealias '+name+' = '+t+'\n')
for f,s in schemas.items():
 if 'type' in s or 'oneOf' in s:emit(s,names[(f,'')],f)
 for k,v in s.get('$defs',{}).items():emit(v,names[(f,k)],f)
path=root/'android/app/src/main/java/dev/roomclimate/data/ContractDtos.kt'
digest=hashlib.sha256(b''.join(p.name.encode()+p.read_bytes() for p in sorted((root/'contracts/schemas').glob('*.json')))).hexdigest()
path.write_text('@file:OptIn(kotlinx.serialization.ExperimentalSerializationApi::class)\n// Generated by android/tools/generate_dtos.py. Source of truth: contracts/schemas.\npackage dev.roomclimate.data\n\nimport kotlinx.serialization.Serializable\nimport kotlinx.serialization.SerialName\nimport kotlinx.serialization.json.JsonClassDiscriminator\n\n'+'const val CONTRACT_SCHEMA_SHA = \"'+digest+'\"\n\n'+'\n'.join(output))
