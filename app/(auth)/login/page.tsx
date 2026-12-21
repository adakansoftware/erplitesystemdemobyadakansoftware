'use client'

import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { Layers } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useAuth } from '@/hooks/use-auth'

export default function LoginPage() {
  const router = useRouter()
  const { currentUser, isReady, login, logout, logoutFailed } = useAuth()
  const [tenantSlug, setTenantSlug] = useState('demo')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')

  const [pending, setPending] = useState(false)
  const [retrying, setRetrying] = useState(false)

  useEffect(() => {
    if (isReady && currentUser) {
      router.replace('/')
    }
  }, [currentUser, isReady, router])

  async function handleLogin() {
    if (pending || retrying) return
    setPending(true)
    try {
      const result = await login(tenantSlug.trim(), email.trim(), password)
      if (!result.ok) {
        toast.error(result.message)
        return
      }
      router.replace('/')
    } catch {
      toast.error('Bağlantı kurulamadı. Tekrar deneyin.')
    } finally {
      setPending(false)
    }
  }

  async function retryLogout() {
    if (pending || retrying) return
    setRetrying(true)
    try {
      if (await logout()) window.location.replace('/login')
      else toast.error('Çıkış doğrulanamadı. Bağlantınızı kontrol edip tekrar deneyin.')
    } finally {
      setRetrying(false)
    }
  }

  return (
    <main className="grid min-h-dvh place-items-center p-4">
      <div className="w-full max-w-sm">
        <div className="mb-6 flex items-center justify-center gap-2 text-lg font-semibold tracking-tight">
          <Layers className="size-9 rounded-lg bg-primary p-2 text-primary-foreground" />
          Adakan ERP
        </div>
        <form
          onSubmit={(event) => {
            event.preventDefault()
            void handleLogin()
          }}
          className="space-y-5 rounded-2xl border bg-card p-6 shadow-sm sm:p-8"
        >
          <h1 className="text-xl font-semibold tracking-tight">Oturum aç</h1>
          {logoutFailed && (
            <div className="space-y-3 rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-sm">
              <p role="alert">
                Sunucu çıkışı doğrulamadı. Oturumunuz hâlâ açık olabilir. Verileriniz bu tarayıcıda gizlendi.
              </p>
              <Button type="button" variant="outline" disabled={pending || retrying} onClick={retryLogout}>
                {retrying ? 'Çıkış deneniyor…' : 'Çıkışı tekrar dene'}
              </Button>
            </div>
          )}
          <label className="block space-y-2 text-sm font-medium">
            İşletme kodu
            <Input required className="h-10" value={tenantSlug} onChange={(event) => setTenantSlug(event.target.value)} />
          </label>
          <label className="block space-y-2 text-sm font-medium">
            E-posta
            <Input required className="h-10" type="email" autoComplete="username" value={email} onChange={(event) => setEmail(event.target.value)} />
          </label>
          <label className="block space-y-2 text-sm font-medium">
            Şifre
            <Input required className="h-10" type="password" autoComplete="current-password" value={password} onChange={(event) => setPassword(event.target.value)} />
          </label>
          <Button className="h-10 w-full" type="submit" disabled={pending || retrying}>
            {pending ? 'Giriş yapılıyor…' : 'Giriş yap'}
          </Button>
        </form>
      </div>
    </main>
  )
}
