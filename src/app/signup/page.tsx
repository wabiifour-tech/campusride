import type { Metadata } from 'next'
import AuthPage from '@/components/rundrive/AuthPage'

export const metadata: Metadata = {
  title: 'Create account · CampusRide',
  robots: { index: false },
}

export default function SignUp() {
  return <AuthPage mode="signup" />
}
