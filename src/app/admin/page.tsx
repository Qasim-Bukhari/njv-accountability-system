import { createClient } from '@/utils/supabase/server'
import { redirect } from 'next/navigation'
import AlertQueue from './AlertQueue'
import SignOutButton from '@/components/SignOutButton'

export default async function AdminDashboard() {
  const supabase = await createClient()

  const { data: { user } } = await supabase.auth.getUser()
  if (!user) redirect('/login')

  // Verify admin role
  const { data: profile } = await supabase
    .from('staff_profiles')
    .select('role, name')
    .eq('id', user.id)
    .single()

  if (!profile || profile.role !== 'super_admin') {
    redirect('/login')
  }

  // Fetch open alerts with student details
  const { data: alerts, error } = await supabase
    .from('transit_alerts')
    .select(`
      id,
      departure_time,
      alert_raised_at,
      status,
      resolution_notes,
      students (
        id,
        full_name,
        batch,
        gender
      ),
      departure_records (
        status,
        notes
      )
    `)
    .eq('status', 'open')
    .order('alert_raised_at', { ascending: false })

  if (error) {
    return (
      <div className="min-h-screen bg-slate-50 p-8">
        <p className="text-red-500">Failed to load alerts: {error.message}</p>
      </div>
    )
  }

  return (
    <div className="min-h-screen bg-slate-950 p-8">
      <div className="max-w-4xl mx-auto">
        <div className="mb-6">
          <div className="flex items-center justify-between">
            <span className="bg-rose-500/20 text-rose-400 text-xs font-semibold px-2.5 py-0.5 rounded">
              Super Admin
            </span>
            <SignOutButton className="text-xs font-medium text-slate-400 hover:text-white" />
          </div>
          <h1 className="text-3xl font-bold text-white mt-2">NJV Transit Control Center</h1>
          <p className="text-slate-400 mt-1">Live transit alerts</p>
        </div>

        <AlertQueue alerts={alerts ?? []} adminId={user.id} />
      </div>
    </div>
  )
}