// Production smoke test for the Owner & Developer Console deployment.
// Target: the live ZCode Sites instance (CampusRide_BASE, default the
// rundrive-vx7h site). Uses the deployment's real owner code (db/.owner_code).
import { readFileSync } from 'fs'

const BASE = process.env.CampusRide_BASE || 'https://rundrive-vx7h.zai-ai.site'
const OWNER_CODE = readFileSync(new URL('../db/.owner_code', import.meta.url), 'utf8').trim()
const TS = Date.now().toString().slice(-6)

let passed = 0, failed = 0
const failures = []
function check(name, cond, detail = '') {
  if (cond) { passed++; console.log(`  ok  ${name}`) }
  else { failed++; failures.push(name + (detail ? ` — ${detail}` : '')); console.log(`FAIL  ${name}${detail ? ` — ${detail}` : ''}`) }
}
async function api(method, path, token, body, headers = {}) {
  const res = await fetch(BASE + path, {
    method,
    headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}), ...headers },
    body: body ? JSON.stringify(body) : undefined,
  })
  let json = null
  try { json = await res.json() } catch {}
  return { status: res.status, json }
}

// 1. Platform up
const lm = await api('GET', '/api/landmarks')
check('1. landmarks endpoint 200 with 33 landmarks', lm.status === 200 && lm.json?.length === 33, `status=${lm.status} n=${lm.json?.length}`)

// 2. Rider signup (matric + PIN) — regression of task 2
const mat = `RUN/SMK/26/${10000 + (Date.now() % 89999)}`
const su = await api('POST', '/api/auth/login', null, { mode: 'signup', role: 'rider', name: `Smoke Rider ${TS}`, matricNo: mat, pin: '2468' })
check('2. rider signup with matric no', su.status === 200 && su.json?.token, `status=${su.status}`)
const riderTok = su.json?.token
const si = await api('POST', '/api/auth/login', null, { mode: 'signin', role: 'rider', matricNo: mat, pin: '2468' })
check('3. rider signs in with matric no + PIN', si.status === 200 && si.json?.token, `status=${si.status}`)

// 3. Owner claim
const badClaim = await api('POST', '/api/owner/claim', riderTok, { code: 'definitely-wrong' })
check('4. wrong owner code rejected (403)', badClaim.status === 403, `status=${badClaim.status}`)
const claim = await api('POST', '/api/owner/claim', riderTok, { code: OWNER_CODE })
check('5. correct owner code claims the console', claim.status === 200 && claim.json?.ok, `status=${claim.status}`)
let st = await api('GET', '/api/state', riderTok)
check('6. state now reports isOwner=true', st.status === 200 && st.json?.me?.isOwner === true, `isOwner=${st.json?.me?.isOwner}`)

// 4. Console endpoints (owner)
const console_ = await api('GET', '/api/owner/console', riderTok)
check('7. console overview accessible', console_.status === 200 && console_.json?.stats, `status=${console_.status}`)
const fin = await api('GET', '/api/owner/finance', riderTok)
check('8. financial dashboard accessible', fin.status === 200 && fin.json?.financials, `status=${fin.status}`)
const tx = await api('GET', '/api/owner/finance?view=transactions', riderTok)
check('9. transaction-level records accessible', tx.status === 200 && Array.isArray(tx.json?.transactions), `status=${tx.status}`)
const setl = await api('GET', '/api/owner/settlements', riderTok)
check('10. settlements list accessible', setl.status === 200 && Array.isArray(setl.json?.settlements), `status=${setl.status}`)
const ppl = await api('GET', '/api/owner/people', riderTok)
check('11. rider/driver management accessible', ppl.status === 200 && ppl.json && 'riders' in ppl.json, `status=${ppl.status}`)
const adm = await api('GET', '/api/owner/admins', riderTok)
check('12. university administration list accessible', adm.status === 200 && Array.isArray(adm.json?.admins), `status=${adm.status}`)
const bk = await api('GET', '/api/owner/backups', riderTok)
check('13. backups list accessible', bk.status === 200 && Array.isArray(bk.json?.backups), `status=${bk.status}`)
const cfg = await api('GET', '/api/owner/settings', riderTok)
check('14. system settings accessible', cfg.status === 200 && cfg.json?.values, `status=${cfg.status}`)
const sec = await api('GET', '/api/owner/console?section=security', riderTok)
check('15. security & audit log section accessible', sec.status === 200, `status=${sec.status}`)

// 5. Step-up MFA
const noStep = await api('POST', '/api/owner/settlements', riderTok, { action: 'create', driverId: 'none', paymentIds: [] })
check('16. sensitive action without step-up rejected', noStep.status === 403 && noStep.json?.stepUpRequired, `status=${noStep.status}`)
const ver = await api('POST', '/api/owner/verify', riderTok, { pin: '2468' })
check('17. PIN step-up verification works', ver.status === 200 && ver.json?.stepUp, `status=${ver.status}`)
const suTok = ver.json?.stepUp

// 6. Role separation — school administrator must NOT reach the console
const staffName = `Smoke Staff ${TS}`
const stf = await api('POST', '/api/auth/login', null, { mode: 'signup', role: 'staff', name: staffName, pin: '2468', staffId: `RUN/DRIVE/${String(Date.now()).slice(-4)}` })
check('18. transport staff signup works', stf.status === 200 && stf.json?.token, `status=${stf.status}`)
const stfTok = stf.json?.token
const stfState = await api('GET', '/api/state', stfTok)
check('19. staff account is school administrator (isAdmin)', stfState.json?.me?.isAdmin === true && stfState.json?.me?.isOwner === false)
const stfConsole = await api('GET', '/api/owner/console', stfTok)
check('20. school administrator BLOCKED from owner console (403)', stfConsole.status === 403, `status=${stfConsole.status}`)
const stfFin = await api('GET', '/api/owner/finance', stfTok)
check('21. school administrator BLOCKED from financials (403)', stfFin.status === 403, `status=${stfFin.status}`)
const stfAdmin = await api('GET', '/api/admin/monitoring', stfTok)
check('22. school administrator CAN use admin oversight', stfAdmin.status === 200, `status=${stfAdmin.status}`)

// 7. Driver regression
const drvName = `Smoke Driver ${TS}`
const dsu = await api('POST', '/api/auth/login', null, { mode: 'signup', role: 'driver', name: drvName, pin: '1357' })
check('23. driver signup works', dsu.status === 200 && dsu.json?.token, `status=${dsu.status}`)
const drvTok = dsu.json?.token
const dreg = await api('POST', '/api/drivers', drvTok, { vehicle: 'Keke', plate: `SMK-${TS}` })
check('24. driver profile registration works', dreg.status === 200, `status=${dreg.status}`)
const dtx = await api('GET', '/api/driver/transactions', drvTok)
check('25. driver transaction history endpoint works', dtx.status === 200, `status=${dtx.status}`)
const drvFin = await api('GET', '/api/owner/finance', drvTok)
check('26. ordinary driver BLOCKED from owner financials (403)', drvFin.status === 403, `status=${drvFin.status}`)

// 8. Owner can manage university administrators (with step-up)
const revoke = await api('POST', '/api/owner/admins', riderTok, { action: 'revoke', userId: stfState.json?.me?.id }, { 'x-owner-stepup': suTok })
check('27. owner revokes school administrator access', revoke.status === 200, `status=${revoke.status} ${JSON.stringify(revoke.json).slice(0,120)}`)
const stfState2 = await api('GET', '/api/state', stfTok)
check('28. revoked account loses admin oversight', stfState2.json?.me?.isAdmin === false, `isAdmin=${stfState2.json?.me?.isAdmin}`)
const stfAdmin2 = await api('GET', '/api/admin/monitoring', stfTok)
check('29. revoked administrator blocked from admin oversight (403)', stfAdmin2.status === 403, `status=${stfAdmin2.status}`)
const grant = await api('POST', '/api/owner/admins', riderTok, { action: 'grant', name: staffName }, { 'x-owner-stepup': suTok })
check('30. owner grants school administrator access', grant.status === 200, `status=${grant.status} ${JSON.stringify(grant.json).slice(0,120)}`)

console.log(`\n${passed} passed, ${failed} failed`)
if (failures.length) { console.log('FAILURES:'); failures.forEach(f => console.log(' - ' + f)); process.exit(1) }
