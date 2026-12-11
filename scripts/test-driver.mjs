import { PrismaClient } from '@prisma/client'

const p = new PrismaClient()
try {
  const d = await p.driver.upsert({
    where: { id: 'test-acct' },
    create: { id: 'test-acct', vehicle: 'Keke', plate: 'RU-999', bankName: 'GTBank', accountNumber: '1234567890', accountName: 'Tunde A.' },
    update: { vehicle: 'Keke', plate: 'RU-999', bankName: 'GTBank', accountNumber: '1234567890', accountName: 'Tunde A.' },
  })
  console.log('OK', d)
} catch (e) {
  console.error('ERR', e)
} finally {
  await p.$disconnect()
}
