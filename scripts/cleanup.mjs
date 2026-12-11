import {PrismaClient} from "@prisma/client"; const p=new PrismaClient(); await p.driver.deleteMany({where:{id:{in:["test-acct","test-floor"]}}}); await p.$disconnect();
