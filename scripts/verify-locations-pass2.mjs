// Second-pass OSM enumeration: generic keywords to catch hostels, halls, gates, theatres.
import { writeFileSync } from 'fs'
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const VIEWBOX = '4.435,7.715,4.500,7.640'
const TERMS = ['Queen Esther', 'Prophet Moses', 'Hostel', 'Hall', 'Gate', 'Humanities',
  'Lecture Theatre', 'Lecture', 'Amphitheatre', 'Theatre', 'BMS', 'Engineering Hostel',
  'Female', 'Male', 'Family Forum', 'Container', '2FK', 'Cafeteria', 'Kitchen', 'Bank',
  'Classroom', 'Department', 'Centre', 'Center', 'Auditorium', ' Chapel', 'Mosque',
  'Water', 'Borehole', 'Dam', 'Generator', 'Power', 'Substation', 'Gym', 'Sport', 'Pitch',
  'Court', 'Field', 'Park', 'Parking', 'Bus', 'Taxi', 'Keke', 'Garage', 'Workshop',
  'Market', 'Shop', 'Store', 'Salon', 'Barber', 'Laundry', 'Tailor', 'Pharmacy', 'Hospital',
  'Clinic', 'Dental', 'Lab', 'Institute', 'Research', 'Dormitory', 'Residence', 'Quarters',
  'Lodge', 'Apartment', 'Flat', 'Office', 'Admin', 'Bursar', 'Registrar', 'Registry',
  'Senate', 'Vice Chancellor', ' Chancellor', 'Rector', 'Dean', 'Faculty', 'College',
  'School', 'University', 'Library', 'Bookshop', 'Bookstore', 'Press', 'Radio', 'Studio',
  'Garden', 'Lake', 'Pond', 'Farm', 'Poultry', 'Piggery', 'Fish']
const byOsm = new Map()
for (const term of TERMS) {
  const url = 'https://nominatim.openstreetmap.org/search?q=' + encodeURIComponent(term) +
    '&format=json&limit=20&viewbox=' + VIEWBOX + '&bounded=1'
  try {
    const res = await fetch(url, { headers: { 'User-Agent': 'rundrive-campus-directory-audit/1.0' } })
    if (!res.ok) { console.error('HTTP', res.status, term); continue }
    for (const r of await res.json()) {
      const key = r.osm_type + '/' + r.osm_id
      if (!byOsm.has(key)) byOsm.set(key, { name: r.name ?? r.display_name.split(',')[0], lat: r.lat, lng: r.lon, type: r.type, cls: r.class })
    }
  } catch (e) { console.error('FAIL', term, e.message) }
  await sleep(1100)
}
const out = [...byOsm.values()].sort((a, b) => a.name.localeCompare(b.name))
writeFileSync('/tmp/verified-pass2.json', JSON.stringify(out, null, 2))
console.log('=== pass 2: ' + out.length + ' features ===')
out.forEach((r) => console.log(r.name + ' | ' + Number(r.lat).toFixed(6) + ',' + Number(r.lng).toFixed(6) + ' | ' + r.cls + '/' + r.type))
