import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'

Deno.serve(async () => {
  const supabase = createClient(
    Deno.env.get('SUPABASE_URL')!,
    Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
  )

  const fifteenMinutesAgo = new Date(Date.now() - 15 * 60 * 1000).toISOString()
  const twentyFourHoursAgo = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString()
  const now = new Date().toISOString()

  // 1. Get departure record IDs that already have alerts raised
  const { data: existingAlerts, error: alertsError } = await supabase
    .from('transit_alerts')
    .select('departure_record_id')
    .not('departure_record_id', 'is', null)

  if (alertsError) {
    console.error('Existing alerts query error:', alertsError)
    return new Response(JSON.stringify({ error: alertsError.message }), { status: 500 })
  }

  const alreadyAlertedIds = (existingAlerts ?? [])
    .map(a => a.departure_record_id)
    .filter(Boolean)

  // 2. Find departure records marked 'left_for_class' older than 15 minutes
  let departureQuery = supabase
    .from('departure_records')
    .select('id, student_id, warden_id, timer_start')
    .eq('status', 'left_for_class')
    .lte('timer_start', fifteenMinutesAgo)
    .gte('timer_start', twentyFourHoursAgo)

  // Exclude already-alerted records
  if (alreadyAlertedIds.length > 0) {
    departureQuery = departureQuery.not('id', 'in', `(${alreadyAlertedIds.join(',')})`)
  }

  const { data: overdueStudents, error: departureError } = await departureQuery

  if (departureError) {
    console.error('Departure query error:', departureError)
    return new Response(JSON.stringify({ error: departureError.message }), { status: 500 })
  }

  if (!overdueStudents || overdueStudents.length === 0) {
    return new Response(JSON.stringify({ message: 'No overdue students found', checked_at: now }), { status: 200 })
  }

  // 3. For each overdue student check if marked present by any teacher
  const results = []

  for (const record of overdueStudents) {
    const { data: presentMarks, error: attendanceError } = await supabase
      .from('attendance_records')
      .select('id')
      .eq('student_id', record.student_id)
      .eq('status', 'present')
      .gte('marked_at', record.timer_start)
      .limit(1)

    if (attendanceError) {
      console.error('Attendance query error:', attendanceError)
      results.push({ student_id: record.student_id, status: 'error', error: attendanceError.message })
      continue
    }

    if (!presentMarks || presentMarks.length === 0) {
      const { error: alertError } = await supabase
        .from('transit_alerts')
        .insert({
          student_id: record.student_id,
          departure_record_id: record.id,
          departure_time: record.timer_start,
          status: 'open',
        })

      if (alertError) {
        console.error('Alert insert error:', alertError)
        results.push({ student_id: record.student_id, status: 'error', error: alertError.message })
      } else {
        results.push({ student_id: record.student_id, status: 'alert_raised' })
      }
    } else {
      results.push({ student_id: record.student_id, status: 'present_confirmed' })
    }
  }

  return new Response(JSON.stringify({ processed: results.length, results, checked_at: now }), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  })
})