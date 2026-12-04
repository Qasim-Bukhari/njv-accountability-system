import { createServerClient } from '@supabase/ssr'
import { NextResponse, type NextRequest } from 'next/server'

const ROLE_HOME: Record<string, string> = {
  super_admin: '/admin',
  warden: '/warden',
  teacher: '/teacher',
}

const PROTECTED_PREFIXES = ['/admin', '/warden', '/teacher']

export async function proxy(request: NextRequest) {
  let supabaseResponse = NextResponse.next({ request })

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll()
        },
        setAll(cookiesToSet) {
          cookiesToSet.forEach(({ name, value }) =>
            request.cookies.set(name, value)
          )
          supabaseResponse = NextResponse.next({ request })
          cookiesToSet.forEach(({ name, value, options }) =>
            supabaseResponse.cookies.set(name, value, options)
          )
        },
      },
    }
  )

  // Redirect while keeping any refreshed session cookies
  const redirectTo = (path: string) => {
    const response = NextResponse.redirect(new URL(path, request.url))
    supabaseResponse.cookies.getAll().forEach(cookie => response.cookies.set(cookie))
    return response
  }

  const { data: { user } } = await supabase.auth.getUser()
  const { pathname } = request.nextUrl

  // Not signed in: only /login is reachable
  if (!user) {
    return pathname === '/login' ? supabaseResponse : redirectTo('/login')
  }

  // Signed in: find their role
  const { data: profile } = await supabase
    .from('staff_profiles')
    .select('role')
    .eq('id', user.id)
    .single()

  const home = profile ? ROLE_HOME[profile.role] : undefined

  // Signed in but no staff profile: show login only (avoids a redirect loop)
  if (!home) {
    return pathname === '/login' ? supabaseResponse : redirectTo('/login')
  }

  // Signed-in users never need the login page or the root page
  if (pathname === '/login' || pathname === '/') {
    return redirectTo(home)
  }

  // Block other roles' portals
  const isProtected = PROTECTED_PREFIXES.some(
    prefix => pathname === prefix || pathname.startsWith(prefix + '/')
  )
  const isOwnPortal = pathname === home || pathname.startsWith(home + '/')

  if (isProtected && !isOwnPortal) {
    return redirectTo(home)
  }

  return supabaseResponse
}

export const config = {
  matcher: [
    '/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)',
  ],
}