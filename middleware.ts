import { createServerClient } from '@supabase/ssr'
import { NextResponse, type NextRequest } from 'next/server'

export async function middleware(request: NextRequest) {
  // Caminho da página para o servidor conferir os menus liberados (sobrescreve o que vier do navegador).
  const headers = new Headers(request.headers)
  headers.set('x-uc-path', request.nextUrl.pathname)
  let response = NextResponse.next({
    request: { headers },
  })

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        get(name: string) {
          return request.cookies.get(name)?.value
        },
        set(name: string, value: string, options: { path?: string; [key: string]: unknown }) {
          response.cookies.set({ name, value, ...options })
        },
        remove(name: string, options: { path?: string; [key: string]: unknown }) {
          response.cookies.set({ name, value: '', ...options })
        },
      },
    }
  )

  const { data: { user } } = await supabase.auth.getUser()

  const path = request.nextUrl.pathname
  const isProtected = path.startsWith('/a/') || path === '/onboarding'
  if (isProtected && !user) {
    const url = request.nextUrl.clone()
    url.pathname = '/login'
    url.searchParams.set('next', path)
    return NextResponse.redirect(url)
  }

  return response
}

export const config = {
  matcher: ['/a/:path*', '/onboarding', '/dashboard/:path*', '/admin/:path*', '/cliente/:path*'],
}
