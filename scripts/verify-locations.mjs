// Verify RUN Ede campus locations against OpenStreetMap (Nominatim).
// Usage: node scripts/verify-locations.mjs
import { writeFileSync } from 'fs'

const VIEWBOX = '4.435,7.715,4.500,7.640' // left,top,right,bottom (bounded to campus area)

const TERMS = [
  // gates / entries
  'Redeemers University Second Gate', 'Second Gate', 'Main Gate', 'Gate',
  // academic
  'Senate Building', 'Vice-Chancellor', 'Bursary', 'Registry',
  'Faculty of Humanities', 'Faculty of Management Science', 'Faculty of Natural Science',
  'Faculty of Social Science', 'Faculty of Law', 'Faculty of Engineering',
  'College of Postgraduate Studies', 'Postgraduate', 'Basic Medical Sciences', 'BMS',
  'Boja Arts Theatre', 'Arts Theatre', 'Auditorium',
  'Madam Abigail Multipurpose Hall', 'Multipurpose Hall',
  'Chief Wole Olanipekun Building', 'Olanipekun',
  'NLT', 'MLT', 'Science Laboratory', 'Laboratory',
  'ICT Lab 1', 'ICT Lab 2', 'Zenith-ICT', 'Zenith', 'ICT',
  'ACEGID', 'CGHDS', 'Centre of Excellence',
  'Tekena Tamuno Library', 'Library',
  'MLT', 'Redeemers University Staff Primary School', 'Staff Primary School',
  'Redeemers University Health Centre', 'Health Centre', 'Medical',
  'Fire Station',
  // hostels
  'Queen Esther Hall', 'Prophet Moses Hall', 'Prophet Moses Extension',
  'Numbers Hostel', 'Postgraduate Hostel', 'Guest House', 'Guesthouse',
  // religious
  'Redeemers University Chapel of Power', 'Chapel of Power', 'Chapel',
  // food
  'Double Portion Cafeteria', 'Manna Palace Cafeteria', 'Mimi Cafeteria', 'Mimi',
  'National Kitchen', 'Numbers Cafeteria', 'Shalom Cafeteria', 'Chop Lyfe',
  'Food Mart', 'FoodMart', 'Sapetro', 'Bakery',
  // commercial
  'Access Bank', 'Zenith Bank', 'Microfinance Bank',
  'Shopping', 'Supermarket', 'Stores',
  // sports
  'Main Field', 'Unity Field', 'Basketball Court', 'Tennis Court', 'Volleyball Court',
  'Sports', 'Gym',
  // other
  'Tourism Village', 'Event Centre', 'Event Center',
  'Staff Quarters', 'Yellow Bus', 'Bus Stop', 'Car Park', 'Parking',
  'Redeemers University, Ede', 'Redeemers University Microfinance Bank',
  'Water', 'Power House', 'Generator', 'Dam',
]

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const seen = new Map() // key lat,lng -> {names:[], tags:{}}
const results = [] // {term, name, lat, lng, type}

for (const term of TERMS) {
  const url =
    'https://nominatim.openstreetmap.org/search?q=' +
    encodeURIComponent(term) +
    '&format=json&limit=5&viewbox=' + VIEWBOX + '&bounded=1&addressdetails=0'
  try {
    const res = await fetch(url, { headers: { 'User-Agent': 'rundrive-campus-directory-audit/1.0' } })
    if (!res.ok) { console.error('HTTP', res.status, term); continue }
    const arr = await res.json()
    for (const r of arr) {
      results.push({ term, name: r.name ?? r.display_name.split(',')[0], lat: r.lat, lng: r.lon, type: r.type, osm: r.osm_type + '/' + r.osm_id })
      const key = r.lat + ',' + r.lon
      if (!seen.has(key)) seen.set(key, { names: new Set(), type: r.type })
      seen.get(key).names.add(r.name ?? term)
    }
  } catch (e) {
    console.error('FAIL', term, e.message)
  }
  await sleep(1100) // Nominatim rate limit: max 1 req/s
}

// group by osm id for dedup
const byOsm = new Map()
for (const r of results) {
  if (!byOsm.has(r.osm)) byOsm.set(r.osm, r)
}
const out = [...byOsm.values()].sort((a, b) => a.name.localeCompare(b.name))
writeFileSync('/tmp/verified-locations.json', JSON.stringify(out, null, 2))
console.log('=== verified against OSM (' + out.length + ' distinct features) ===')
out.forEach((r) => console.log(r.name + ' | ' + Number(r.lat).toFixed(6) + ',' + Number(r.lng).toFixed(6) + ' | ' + r.type + ' | ' + r.osm))
