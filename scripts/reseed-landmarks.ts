// One-off: clear the Landmark table so the next /api/state call reseeds it
// from the updated SEED_LANDMARKS list. Ride/driver/user data is untouched.
import { PrismaClient } from '@prisma/client'

const db = new PrismaClient()
const r = await db.landmark.deleteMany({})
console.log('landmarks deleted:', r.count)
await db.$disconnect()
