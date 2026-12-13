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
  const { currentUser, isReady, login } = useAuth()
  const [tenantSlug, setTenantSlug] = useState('demo')
  const [email, setEmail] = useState('admin@demo.com')
  const [password, setPassword] = useState('')

  const [pending, setPending] = useState(false)

  useEffect(() => {
    if (isReady && currentUser) {
      router.replace('/')
    }
  }, [currentUser, isReady, router])

  async function handleLogin() {
    if (pending) return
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
          <Button className="h-10 w-full" type="submit" disabled={pending}>
            {pending ? 'Giriş yapılıyor…' : 'Giriş yap'}
          </Button>
          <details className="border-t pt-4 text-sm">
            <summary className="cursor-pointer font-medium text-muted-foreground">Demo hesabı seç</summary>
            <div className="mt-3 flex gap-2">
              {['admin', 'satis'].map((account) => (
                <Button key={account} type="button" variant="outline" disabled={pending} onClick={() => {
                  setTenantSlug('demo')
                  setEmail(account + '@demo.com')
                  setPassword('demo123')
                }}>
                  {account === 'admin' ? 'Yönetici' : 'Satış'}
                </Button>
              ))}
            </div>
          </details>
        </form>
      </div>
    </main>
  )
}
