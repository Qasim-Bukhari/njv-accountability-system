import { logout } from '@/app/logout/actions'

export default function SignOutButton({ className }: { className?: string }) {
  return (
    <form action={logout}>
      <button type="submit" className={className}>
        Sign out
      </button>
    </form>
  )
}