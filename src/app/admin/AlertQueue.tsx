'use client'

import { useEffect, useState } from 'react'
import { createClient } from '@/utils/supabase/client'

type Alert = {
  id: number
  departure_time: string
  alert_raised_at: string
  status: string
  resolution_notes: string | null
  students: {
    id: number
    full_name: string
    batch: string
    gender: string
  } | null
  departure_records: {
    status: string
    notes: string | null
  } | null
}

type Props = {
  alerts: Alert[]
  adminId: string
}

const ALERT_SELECT = `
  id,
  departure_time,
  alert_raised_at,
  status,
  resolution_notes,
  students ( id, full_name, batch, gender ),
  departure_records ( status, notes )
`

const WARDEN_STATUS_LABELS: Record<string, string> = {
  left_for_class: 'Left for Class',
  sick_ill: 'Sick / Ill',
  specific_reason: 'Specific Reason',
  no_uniform_laundry: 'No Uniform - Laundry',
  no_uniform_shoes: 'No Uniform - Shoes',
  no_uniform_other: 'No Uniform - Other',
}

function formatTime(iso: string) {
  return new Date(iso).toLocaleTimeString('en-PK', {
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'Asia/Karachi',
  })
}

function timeAgo(iso: string, now: number) {
  const minutes = Math.max(0, Math.floor((now - new Date(iso).getTime()) / 60000))
  if (minutes < 60) return `${minutes}m ago`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `${hours}h ${minutes % 60}m ago`
  const days = Math.floor(hours / 24)
  return `${days}d ${hours % 24}h ago`
}

export default function AlertQueue({ alerts: initialAlerts, adminId }: Props) {
  const [supabase] = useState(() => createClient())
  const [alerts, setAlerts] = useState<Alert[]>(initialAlerts)
  const [resolutionNotes, setResolutionNotes] = useState<Record<number, string>>({})
  const [loading, setLoading] = useState<Record<number, boolean>>({})
  const [errors, setErrors] = useState<Record<number, string>>({})
  const [now, setNow] = useState<number | null>(null)

  // Tick every 30s so "x minutes ago" stays current (set after mount to avoid hydration mismatch)
  useEffect(() => {
    setNow(Date.now())
    const timer = setInterval(() => setNow(Date.now()), 30000)
    return () => clearInterval(timer)
  }, [])

  // Live updates: new alerts appear, resolved alerts disappear
  useEffect(() => {
    const channel = supabase
      .channel('transit-alerts-live')
      .on(
        'postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'transit_alerts' },
        async payload => {
          const id = payload.new.id as number
          const { data } = await supabase
            .from('transit_alerts')
            .select(ALERT_SELECT)
            .eq('id', id)
            .single()

          if (data && data.status === 'open') {
            setAlerts(prev =>
              prev.some(a => a.id === id) ? prev : [data as unknown as Alert, ...prev]
            )
          }
        }
      )
      .on(
        'postgres_changes',
        { event: 'UPDATE', schema: 'public', table: 'transit_alerts' },
        payload => {
          if (payload.new.status === 'resolved') {
            setAlerts(prev => prev.filter(a => a.id !== payload.new.id))
          }
        }
      )
      .subscribe()

    return () => {
      supabase.removeChannel(channel)
    }
  }, [supabase])

  const handleResolve = async (alertId: number) => {
    const notes = resolutionNotes[alertId]
    if (!notes || notes.trim() === '') {
      setErrors(prev => ({ ...prev, [alertId]: 'Resolution notes required.' }))
      return
    }

    setLoading(prev => ({ ...prev, [alertId]: true }))
    setErrors(prev => ({ ...prev, [alertId]: '' }))

    const { error } = await supabase
      .from('transit_alerts')
      .update({
        status: 'resolved',
        resolved_by: adminId,
        resolution_notes: notes.trim(),
      })
      .eq('id', alertId)

    setLoading(prev => ({ ...prev, [alertId]: false }))

    if (error) {
      setErrors(prev => ({ ...prev, [alertId]: error.message }))
    } else {
      setAlerts(prev => prev.filter(a => a.id !== alertId))
    }
  }

  const countLine =
    alerts.length > 0
      ? `${alerts.length} open alert${alerts.length > 1 ? 's' : ''} requiring attention`
      : 'All students accounted for'

  return (
    <div>
      <p className="text-slate-300 text-sm font-medium mb-4">{countLine}</p>

      {alerts.length === 0 ? (
        <div className="bg-slate-900 border border-slate-800 rounded-xl p-12 text-center">
          <p className="text-slate-300 font-semibold">No open alerts</p>
          <p className="text-slate-500 text-sm mt-1">All students have been accounted for</p>
        </div>
      ) : (
        <div className="space-y-4">
          {alerts.map(alert => (
            <div
              key={alert.id}
              className="bg-slate-900 border border-rose-500/30 rounded-xl p-5"
            >
              <div className="flex items-start justify-between mb-4">
                <div>
                  <div className="flex items-center gap-2 mb-1">
                    <span className="w-2 h-2 bg-rose-500 rounded-full animate-pulse" />
                    <p className="font-semibold text-white text-lg">
                      {alert.students?.full_name ?? 'Unknown Student'}
                    </p>
                  </div>
                  <p className="text-slate-400 text-sm">
                    {alert.students?.batch} - departed at {formatTime(alert.departure_time)}
                  </p>
                  <p className="text-slate-500 text-xs mt-0.5">
                    Alert raised {now === null ? '' : timeAgo(alert.alert_raised_at, now)}
                  </p>
                </div>
                <span className="text-xs font-semibold bg-rose-500/20 text-rose-400 px-2.5 py-1 rounded-full">
                  MISSING
                </span>
              </div>

              {alert.departure_records && (
                <p className="text-xs text-slate-500 mb-4">
                  Warden status:{' '}
                  {WARDEN_STATUS_LABELS[alert.departure_records.status] ??
                    alert.departure_records.status}
                  {alert.departure_records.notes ? ` - ${alert.departure_records.notes}` : ''}
                </p>
              )}

              <div className="space-y-2">
                <textarea
                  rows={2}
                  placeholder="Enter resolution notes (required)..."
                  value={resolutionNotes[alert.id] || ''}
                  onChange={e =>
                    setResolutionNotes(prev => ({ ...prev, [alert.id]: e.target.value }))
                  }
                  className="w-full bg-slate-800 border border-slate-700 rounded-lg px-3 py-2 text-sm text-white placeholder-slate-500 focus:outline-none focus:border-rose-500 resize-none"
                />

                {errors[alert.id] && (
                  <p className="text-xs text-rose-400">{errors[alert.id]}</p>
                )}

                <button
                  onClick={() => handleResolve(alert.id)}
                  disabled={loading[alert.id]}
                  className="w-full bg-rose-600 hover:bg-rose-500 disabled:bg-slate-700 text-white text-sm font-semibold py-2 rounded-lg transition-all"
                >
                  {loading[alert.id] ? 'Resolving...' : 'Mark Resolved'}
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}