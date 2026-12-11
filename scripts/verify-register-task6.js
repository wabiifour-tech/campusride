// Verify the DIRECTORY in locations.ts against the task-6 authoritative
// register: exact names, exact classifications, exact counts.
const fs = require('fs')
const src = fs.readFileSync('/home/z/my-project/src/lib/rundrive/locations.ts', 'utf8')

// Extract each entry object literal from the DIRECTORY array.
const start = src.indexOf('export const DIRECTORY')
const arrayStart = src.indexOf('= [', start) + 1
// find matching close bracket
let depth = 0, i = arrayStart
for (; i < src.length; i++) {
  if (src[i] === '[') depth++
  else if (src[i] === ']') { depth--; if (depth === 0) break }
}
const body = src.slice(arrayStart + 1, i)

// Extract object literals passed to entry({...}) inside the array
const entries = []
let idx = 0
while (true) {
  const s = body.indexOf('entry(', idx)
  if (s === -1) break
  const brace = body.indexOf('{', s)
  if (brace === -1) break
  let depth = 0, j = brace
  for (; j < body.length; j++) {
    if (body[j] === '{') depth++
    else if (body[j] === '}') { depth--; if (depth === 0) break }
  }
  entries.push(body.slice(brace + 1, j))
  idx = j + 1
}

const parse = (e) => {
  const get = (k) => {
    const m = e.match(new RegExp("\\b" + k + "\\s*:\\s*(?:'([^']*)'|\"([^\"]*)\"|([^,\\n]+))"))
    if (!m) return undefined
    return m[1] ?? m[2] ?? m[3]?.trim()
  }
  return {
    name: get('name'),
    active: get('active') === undefined ? true : get('active') === 'true',
    fareClass: get('fareClass') || 'standard',
    verified: get('verified') === 'true',
  }
}

const list = entries.map(parse).filter((e) => e.name)
const active = list.filter((e) => e.active)
const standard = active.filter((e) => e.fareClass === 'standard').map((e) => e.name)
const higher = active.filter((e) => e.fareClass === 'higher').map((e) => e.name)

const TASK_STANDARD = ["Boja Arts Theatre","Bursary and Registry Offices","College of Postgraduate Studies","Faculty of Humanities","Faculty of Management Sciences","Faculty of Natural Sciences","Faculty of Social Sciences","Faculty of Computing and Digital Technologies","Postgraduate Building","Senate Building","Vice-Chancellor's Office","Zenith-ICT","ICT Lab 1","ICT Lab 2","Biology Laboratory","Biochemistry Laboratory","Mass Communication Studio","MLT","NLT","Main Male Hostel","Main Female Hostel","Queen Esther Hostel","Numbers Hostel","Prophet Moses Hostel","Prophet Moses Extension","Male/Female Hostel Extension","University Library","Redeemer's University Chapel of Power","University Auditorium / Chapel","Gethsemane Garden","Wall of Fame","Manna Palace Cafeteria","Mimi's Cafeteria","Double Portion Cafeteria","National Kitchen Cafeteria","National Kitchen Cafeteria 1","Numbers Cafeteria","RCCG National Kitchen","Shalom Cafeteria","Chop Lyfe","Food Mart","Bakery","Access Bank","Zenith Bank","Redeemer's University Microfinance Bank","Container","CRM","RUN Consult","Main Field","Unity Field","Basketball Court","Volleyball Court","Tennis Court","Sports Field","Redeemer's University Health Centre","Tourism Village","Redeemer's University Staff Primary School","Main Gate","University Library Entrance"]

const TASK_HIGHER = ["Faculty of Engineering","Faculty of Law","Faculty of Basic Medical Sciences","Faculty of Built Environment Studies","Earth Sciences","SAPETRO Lecture Theatre","Natural Sciences Lecture Hall","Engineering Workshop","Engineering Male Hostel","Staff Quarters","Guest House","Tekena Tamuno Library","Redeemer's University Fire Station","ACEGID","Event Centre","Yellow Bus","Second Gate","Akoda Junction","Akoda","Engineering Male Hostel Entrance","SAPETRO Lecture Theatre Entrance","Staff Quarters Entrance"]

const norm = (s) => s.trim().toLowerCase().replace(/\s+/g, ' ')
let fail = 0
const cmp = (label, taskNames, codeNames) => {
  const t = taskNames.map(norm), c = codeNames.map(norm)
  const missing = taskNames.filter((n) => !c.includes(norm(n)))
  const extra = codeNames.filter((n) => !t.includes(norm(n)))
  const dup = codeNames.filter((n, k) => c.indexOf(norm(n)) !== k)
  console.log(`\n== ${label}: task=${taskNames.length} code=${codeNames.length}`)
  if (missing.length) { fail++; console.log('  MISSING FROM CODE:', missing) }
  if (extra.length) { fail++; console.log('  EXTRA IN CODE:', extra) }
  if (dup.length) { fail++; console.log('  DUPLICATES:', dup) }
  if (!missing.length && !extra.length && !dup.length && taskNames.length === codeNames.length)
    console.log('  EXACT MATCH')
}
cmp('STANDARD (₦150)', TASK_STANDARD, standard)
cmp('HIGHER (₦200)', TASK_HIGHER, higher)
console.log(`\nTotal active: ${active.length} (expect 81)`)
if (active.length !== 81) fail++
console.log(fail === 0 ? '\nALL REGISTER CHECKS PASSED' : `\n${fail} CHECK(S) FAILED`)
process.exit(fail === 0 ? 0 : 1)
