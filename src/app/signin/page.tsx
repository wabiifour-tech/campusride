import type { Metadata } from 'next'
import AuthPage from '@/components/rundrive/AuthPage'

export const metadata: Metadata = {
  title: 'Sign in · CampusRide',
  robots: { index: false },
}

export default function SignIn() {
  return <AuthPage mode="signin" />
}
