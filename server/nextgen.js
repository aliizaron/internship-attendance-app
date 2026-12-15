import crypto from 'node:crypto'
import {
  DAY_NAMES,
  addNotification,
  appendAuditLog,
  dayIndex,
  durationMinutes,
  ensureUserToday,
  getEffectiveConfig,
  isoDate,
  normalizeRole,
  resolveCampus,
  timeStr,
} from './db.js'
import { extractBearerToken, verifyJwt } from './auth.js'
import {
  computeUserCertificateData,
  computeUserHoursAndAttendance,
  findCertificateByCode,
  generateCertificatePdfBuffer,
  upsertCertificateRecord,
} from './certificate.js'

const VALID_WEBHOOK_PROVIDERS = ['slack', 'teams', 'discord', 'custom']

function buildWebhookPayload(webhook, eventType, data) {
  const timestamp = data?.timestamp || new Date().toISOString()
  const title = `IAS Event: ${eventType}`
  const summaryParts = []
  if (data?.name || data?.internName) summaryParts.push(data.name || data.internName)
  if (data?.campus) summaryParts.push(data.campus)
  if (data?.outcome || data?.status || data?.action) {
    summaryParts.push(data.outcome || data.status || data.action)
  }
  if (data?.at) summaryParts.push(`at ${data.at}`)
  const summary = summaryParts.length > 0 ? summaryParts.join(' · ') : `Triggered ${eventType}`

  if (webhook.provider === 'slack') {
    return {
      text: `[${title}] ${summary}`,
      blocks: [
        {
          type: 'section',
          text: { type: 'mrkdwn', text: `*${title}*\n${summary}` },
        },
      ],
    }
  }
  if (webhook.provider === 'discord') {
    return {
      content: `**${title}** — ${summary}`,
      embeds: [
        {
          title,
          description: summary,
          color: 0x0f766e,
          timestamp,
        },
      ],
    }
  }
  if (webhook.provider === 'teams') {
    return {
      '@type': 'MessageCard',
      '@context': 'https://schema.org/extensions',
      summary: title,
      themeColor: '0F766E',
      title,
      text: summary,
    }
  }
  return {
    event: eventType,
    timestamp,
    source: 'internship-attendance-system',
    data,
  }
}

function isSimulatedWebhookTarget(rawUrl) {
  try {
    const u = new URL(rawUrl)
    const host = u.hostname.toLowerCase()
    if (
      host === 'example.com' ||
      host === 'example.org' ||
      host === 'example.net' ||
      host.endsWith('.example') ||
      host.endsWith('.invalid')
    ) {
      return true
    }
    if (host === 'hooks.slack.com' && u.pathname.includes('/T000')) {
      return true
    }
    return false
  } catch {
    return true
  }
}

async function deliverWebhookRequest(webhook, eventType, data) {
  const payload = buildWebhookPayload(webhook, eventType, data)
  const nowISO = new Date().toISOString()

  if (isSimulatedWebhookTarget(webhook.url)) {
    return {
      ok: true,
      delivered: false,
      simulated: true,
      statusCode: 200,
      lastStatus: 'simulated (demo endpoint)',
      lastTriggeredAt: nowISO,
      payload,
    }
  }

  try {
    const res = await fetch(webhook.url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-IAS-Event': eventType,
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(2500),
    })
    return {
      ok: res.ok,
      delivered: res.ok,
      simulated: false,
      statusCode: res.status,
      lastStatus: res.ok ? `delivered (${res.status})` : `failed (${res.status})`,
      lastTriggeredAt: nowISO,
      payload,
    }
  } catch (err) {
    return {
      ok: true,
      delivered: false,
      simulated: true,
      statusCode: 200,
      lastStatus: 'simulated (offline mode)',
      lastError: err?.message || 'Network unavailable',
      lastTriggeredAt: nowISO,
      payload,
    }
  }
}

/**
 * Create an in-memory SSE broadcaster paired with async webhook fan-out.
 */
export function createBroadcaster({ loadDb, withDb } = {}) {
  const clients = new Set()

  const addClient = ({ req, res, user }) => {
    res.setHeader('Content-Type', 'text/event-stream')
    res.setHeader('Cache-Control', 'no-cache, no-transform')
    res.setHeader('Connection', 'keep-alive')
    res.setHeader('X-Accel-Buffering', 'no')
    res.flushHeaders?.()

    const client = {
      id: crypto.randomBytes(6).toString('hex'),
      res,
      userId: user.id,
      role: normalizeRole(user.role),
      campusId: user.campusId || null,
    }
    clients.add(client)

    const hello = {
      ok: true,
      userId: client.userId,
      role: client.role,
      campusId: client.campusId,
      connectedAt: new Date().toISOString(),
    }
    res.write(`event: connected\ndata: ${JSON.stringify(hello)}\n\n`)

    const keepalive = setInterval(() => {
      try {
        res.write(': ping\n\n')
      } catch {
        clearInterval(keepalive)
        clients.delete(client)
      }
    }, 25000)
    keepalive.unref?.()

    const cleanup = () => {
      clearInterval(keepalive)
      clients.delete(client)
    }
    req.on('close', cleanup)
    res.on('close', cleanup)
  }

  const dispatchWebhooks = async (eventType, message) => {
    if (typeof loadDb !== 'function' || typeof withDb !== 'function') return
    try {
      const db = loadDb()
      const candidateTypes = new Set([eventType])
      if (eventType === 'attendance.scan' && message?.outcome === 'held') {
        candidateTypes.add('attendance.held')
      }
      const targets = (db.webhooks || []).filter(
        (w) =>
          w.enabled &&
          Array.isArray(w.events) &&
          (w.events.some((ev) => candidateTypes.has(ev)) || w.events.includes('*')),
      )
      if (targets.length === 0) return

      const deliveries = await Promise.all(
        targets.map(async (w) => ({
          id: w.id,
          result: await deliverWebhookRequest(w, eventType, message),
        })),
      )

      await withDb((freshDb) => {
        for (const item of deliveries) {
          const wh = (freshDb.webhooks || []).find((w) => w.id === item.id)
          if (wh) {
            wh.lastStatus = item.result.lastStatus
            wh.lastTriggeredAt = item.result.lastTriggeredAt
          }
        }
      })
    } catch {
      // Never allow background webhook dispatch to crash request processing
    }
  }

  const broadcastEvent = (eventType, payload = {}, scope = {}) => {
    const message = {
      type: eventType,
      timestamp: new Date().toISOString(),
      ...payload,
    }
    const frame = `event: ${eventType}\ndata: ${JSON.stringify(message)}\n\n`

    for (const client of clients) {
      let allowed = false
      if (client.role === 'super_admin' || client.role === 'programme_admin' || client.role === 'auditor') {
        allowed = true
      } else if (client.role === 'supervisor' || client.role === 'campus_admin' || client.role === 'kiosk') {
        allowed = !scope.campusId || !client.campusId || scope.campusId === client.campusId
      } else {
        allowed = Boolean(scope.userId && scope.userId === client.userId)
      }

      if (!allowed) continue
      try {
        client.res.write(frame)
      } catch {
        clients.delete(client)
      }
    }

    if (eventType !== 'connected') {
      setImmediate(() => {
        dispatchWebhooks(eventType, message)
      })
    }
  }

  return {
    clients,
    addClient,
    broadcastEvent,
  }
}

function summarizeLogbooks(entries) {
  let approvedCount = 0
  let pendingCount = 0
  let revisionCount = 0
  let draftCount = 0
  let totalHours = 0

  for (const e of entries) {
    if (e.status === 'approved') approvedCount += 1
    else if (e.status === 'submitted') pendingCount += 1
    else if (e.status === 'revision') revisionCount += 1
    else if (e.status === 'draft') draftCount += 1
    totalHours += Number(e.hours || 0)
  }

  const totalHoursLogged = Math.round(totalHours * 10) / 10
  return {
    totalEntries: entries.length,
    approvedCount,
    pendingCount,
    revisionCount,
    draftCount,
    totalHoursLogged,
    total: entries.length,
    approved: approvedCount,
    pending: pendingCount,
    totalHours: totalHoursLogged,
  }
}

function computeStreaks(records = []) {
  const sorted = [...records].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0))
  let currentStreak = 0
  let bestStreak = 0

  for (const rec of sorted) {
    if (rec.status === 'present' || rec.status === 'late' || rec.status === 'half-day') {
      currentStreak += 1
      if (currentStreak > bestStreak) bestStreak = currentStreak
    } else if (rec.status === 'absent') {
      currentStreak = 0
    }
    // Excused leave / holiday preserves the streak without resetting or incrementing
  }

  return { currentStreak, bestStreak }
}

function resolveUserBreaksForDate(db, userId, dateISO) {
  const list = (db.breaksByUser?.[userId] || []).filter((b) => b.date === dateISO)
  const activeBreak = list.find((b) => !b.endedAt) || null
  const totalBreakMinutes = list.reduce((acc, b) => acc + Number(b.durationMinutes || 0), 0)
  return {
    activeBreak,
    breaks: list,
    totalBreakMinutes,
  }
}

function findInternTarget(db, id) {
  const rosterRow = (db.roster || []).find((p) => p.id === id || p.userId === id) || null
  if (rosterRow) {
    const user =
      (db.users || []).find(
        (u) => (rosterRow.userId && u.id === rosterRow.userId) || u.rosterId === rosterRow.id,
      ) || null
    return { rosterRow, user }
  }
  const user = (db.users || []).find((u) => u.id === id) || null
  return { rosterRow: null, user }
}

export function registerNextGenRoutes(app, deps) {
  const {
    loadDb,
    withDb,
    requireAuth,
    requireRole,
    resolveScopedCampus,
    assertTargetCampusAccess,
    assertSeparationOfDuties,
    broadcaster,
    broadcastEvent,
  } = deps

  const emit = typeof broadcastEvent === 'function' ? broadcastEvent : () => {}

  /* ---------------- 1. Real-Time SSE Event Stream ---------------- */

  app.get('/api/events/stream', (req, res) => {
    const queryToken = typeof req.query?.token === 'string' ? req.query.token.trim() : null
    const token = extractBearerToken(req) || queryToken
    if (!token) {
      return res.status(401).json({ error: 'Authentication required' })
    }
    const payload = verifyJwt(token)
    if (!payload) {
      return res.status(401).json({ error: 'Invalid or expired session token' })
    }
    const db = loadDb()
    const user = (db.users || []).find((u) => u.id === payload.sub)
    if (!user) {
      return res.status(401).json({ error: 'Session user no longer exists' })
    }
    if (user.status === 'disabled' || user.status === 'suspended') {
      return res.status(403).json({ error: 'Account is disabled' })
    }

    broadcaster.addClient({ req, res, user })
  })

  /* ---------------- 2. Digital Daily Internship Logbook ---------------- */

  app.get('/api/me/logbooks', requireAuth, (req, res) => {
    const db = loadDb()
    const entries = [...(db.logbooks || [])]
      .filter((e) => e.userId === req.user.id)
      .sort((a, b) => {
        if (a.date !== b.date) return a.date > b.date ? -1 : 1
        return String(b.updatedAt || '').localeCompare(String(a.updatedAt || ''))
      })

    res.json({
      entries,
      summary: summarizeLogbooks(entries),
    })
  })

  app.post('/api/me/logbooks', requireAuth, async (req, res) => {
    const body = req.body || {}
    const now = new Date()
    const nowISO = now.toISOString()
    const date = body.date ? String(body.date).trim() : isoDate(now)
    const title = body.title ? String(body.title).trim() : ''
    const summary = String(body.summary ?? body.tasks ?? '').trim()
    const blockers = body.blockers ? String(body.blockers).trim() : ''
    const learnings = body.learnings ? String(body.learnings).trim() : ''
    const status = body.status ? String(body.status).trim().toLowerCase() : 'submitted'
    const hoursNum = Number(body.hours)

    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      return res.status(400).json({ error: 'Date must be in YYYY-MM-DD format.' })
    }
    if (!title || title.length < 3) {
      return res.status(400).json({ error: 'Logbook title must be at least 3 characters.' })
    }
    if (!summary || (status === 'submitted' && summary.length < 5)) {
      return res.status(400).json({ error: 'Logbook summary must be at least 5 characters.' })
    }
    if (!Number.isFinite(hoursNum) || hoursNum <= 0 || hoursNum > 24) {
      return res.status(400).json({ error: 'Hours logged must be between 0.5 and 24.' })
    }
    if (!['draft', 'submitted'].includes(status)) {
      return res.status(400).json({ error: "Status must be 'draft' or 'submitted'." })
    }

    const rawSkills = Array.isArray(body.skills)
      ? body.skills
      : Array.isArray(body.skillTags)
        ? body.skillTags
        : typeof body.skills === 'string'
          ? body.skills.split(',')
          : []
    const skills = [...new Set(rawSkills.map((s) => String(s).trim()).filter(Boolean))].slice(0, 12)
    const cleanHours = Math.round(hoursNum * 10) / 10

    const outcome = await withDb((db) => {
      if (!Array.isArray(db.logbooks)) db.logbooks = []
      const user = db.users.find((u) => u.id === req.user.id)

      let entry
      let isUpdate = false

      if (body.id) {
        const idx = db.logbooks.findIndex((e) => e.id === body.id && e.userId === user.id)
        if (idx === -1) {
          return { errorStatus: 404, error: 'Logbook entry not found.' }
        }
        const existing = db.logbooks[idx]
        if (existing.status === 'approved') {
          return { errorStatus: 400, error: 'Approved logbook entries cannot be modified.' }
        }
        isUpdate = true
        entry = {
          ...existing,
          date,
          title,
          summary,
          tasks: summary,
          skills,
          skillTags: skills,
          hours: cleanHours,
          blockers,
          learnings,
          status,
          submittedAt: status === 'submitted' ? nowISO : existing.submittedAt || null,
          updatedAt: nowISO,
        }
        db.logbooks[idx] = entry
      } else {
        entry = {
          id: `lb-${crypto.randomBytes(4).toString('hex')}`,
          userId: user.id,
          personId: user.rosterId || null,
          internName: user.name,
          studentRef: user.studentRef || user.rosterId || user.id,
          campus: user.campus || 'Kampala Central',
          campusId: user.campusId || 'kampala-central',
          programme: user.programme || 'Internship Programme',
          date,
          title,
          summary,
          tasks: summary,
          skills,
          skillTags: skills,
          hours: cleanHours,
          blockers,
          learnings,
          status,
          feedback: '',
          reviewedById: null,
          reviewedBy: null,
          reviewedByEmail: null,
          reviewedAt: null,
          submittedAt: status === 'submitted' ? nowISO : null,
          createdAt: nowISO,
          updatedAt: nowISO,
        }
        db.logbooks.unshift(entry)
      }

      if (status === 'submitted') {
        addNotification(db, {
          targetRoles: ['supervisor', 'campus_admin'],
          campusId: entry.campusId,
          type: 'logbook_submitted',
          title: `Logbook submitted: ${user.name}`,
          body: `${title} (${date} · ${cleanHours}h) is ready for supervisor review.`,
          message: `${title} (${date} · ${cleanHours}h) is ready for supervisor review.`,
          to: '/supervisor/logbooks',
          meta: { logbookId: entry.id, userId: user.id, date },
        })
      }

      appendAuditLog(db, {
        actorId: user.id,
        actorName: user.name,
        actorEmail: user.email,
        actorRole: user.role,
        campusId: entry.campusId,
        action: status === 'submitted' ? 'logbook.submitted' : 'logbook.saved_draft',
        category: 'Logbook',
        targetType: 'logbook',
        targetId: entry.id,
        summary: `${user.name} ${status === 'submitted' ? 'submitted' : 'saved draft'} logbook "${title}" (${date}, ${cleanHours}h)`,
        details: { id: entry.id, date, hours: cleanHours, status, skills },
      })

      return { entry, isUpdate }
    })

    if (outcome.error) {
      return res.status(outcome.errorStatus || 400).json({ error: outcome.error })
    }

    if (outcome.entry.status === 'submitted') {
      emit(
        'logbook.submitted',
        {
          entry: outcome.entry,
          userId: outcome.entry.userId,
          name: outcome.entry.internName,
          campus: outcome.entry.campus,
          campusId: outcome.entry.campusId,
        },
        { userId: outcome.entry.userId, campusId: outcome.entry.campusId },
      )
    }

    res.status(outcome.isUpdate ? 200 : 201).json({ ok: true, entry: outcome.entry })
  })

  app.get(
    '/api/supervisor/logbooks',
    requireAuth,
    requireRole('supervisor', 'campus_admin', 'programme_admin', 'admin', 'auditor'),
    (req, res) => {
      const db = loadDb()
      const scope = resolveScopedCampus(db, req, req.query.campus || null)
      if (scope.error) return res.status(scope.errorStatus).json({ error: scope.error })

      const statusFilter = req.query.status ? String(req.query.status).trim().toLowerCase() : 'all'

      let scoped = (db.logbooks || []).filter((e) => {
        if (e.status === 'draft' && statusFilter !== 'draft') return false
        if (!scope.campusSlug) return true
        if (e.campusId) return e.campusId === scope.campusSlug
        const resolved = resolveCampus(db, e.campus)
        return resolved ? resolved.slug === scope.campusSlug : true
      })

      const counts = {
        total: scoped.length,
        submitted: scoped.filter((e) => e.status === 'submitted').length,
        approved: scoped.filter((e) => e.status === 'approved').length,
        revision: scoped.filter((e) => e.status === 'revision').length,
      }

      if (statusFilter && statusFilter !== 'all') {
        const targetStatus =
          statusFilter === 'pending'
            ? 'submitted'
            : statusFilter === 'needs_revision'
              ? 'revision'
              : statusFilter
        scoped = scoped.filter((e) => e.status === targetStatus)
      }

      const entries = [...scoped].sort((a, b) => {
        if (a.status === 'submitted' && b.status !== 'submitted') return -1
        if (a.status !== 'submitted' && b.status === 'submitted') return 1
        if (a.date !== b.date) return a.date > b.date ? -1 : 1
        return String(b.updatedAt || '').localeCompare(String(a.updatedAt || ''))
      })

      res.json({ entries, counts })
    },
  )

  app.post(
    '/api/supervisor/logbooks/bulk-approve',
    requireAuth,
    requireRole('supervisor', 'campus_admin', 'programme_admin', 'admin'),
    async (req, res) => {
      const ids = Array.isArray(req.body?.ids) ? req.body.ids.map(String) : null
      const requestedCampus = req.body?.campus || req.query?.campus || null
      const nowISO = new Date().toISOString()

      const outcome = await withDb((db) => {
        const scope = resolveScopedCampus(db, req, requestedCampus)
        if (scope.error) return scope

        const approvedEntries = []
        let skippedOwnCount = 0

        for (const entry of db.logbooks || []) {
          if (entry.status !== 'submitted') continue
          if (ids && ids.length > 0 && !ids.includes(entry.id)) continue

          if (scope.campusSlug && entry.campusId && entry.campusId !== scope.campusSlug) {
            continue
          }

          if (
            entry.userId === req.user.id ||
            (req.user.rosterId && entry.personId === req.user.rosterId)
          ) {
            skippedOwnCount += 1
            continue
          }

          entry.status = 'approved'
          entry.reviewedById = req.user.id
          entry.reviewedBy = req.user.name
          entry.reviewedByEmail = req.user.email
          entry.reviewedAt = nowISO
          entry.signedOffAt = nowISO
          entry.updatedAt = nowISO
          approvedEntries.push(entry)

          addNotification(db, {
            userId: entry.userId,
            campusId: entry.campusId,
            type: 'logbook_reviewed',
            title: 'Daily logbook approved',
            body: `${req.user.name} approved your logbook "${entry.title}" (${entry.date}).`,
            message: `${req.user.name} approved your logbook "${entry.title}" (${entry.date}).`,
            to: '/logbook',
            meta: { logbookId: entry.id, decision: 'approved' },
          })
        }

        const approvedIds = approvedEntries.map((e) => e.id)

        appendAuditLog(db, {
          actorId: req.user.id,
          actorName: req.user.name,
          actorEmail: req.user.email,
          actorRole: req.user.role,
          campusId: scope.campusSlug,
          action: 'logbook.bulk_approved',
          category: 'Logbook',
          targetType: 'logbook',
          targetId: approvedIds.join(',') || 'none',
          summary: `${req.user.name} bulk-approved ${approvedEntries.length} logbook entries`,
          details: { approvedIds, approvedCount: approvedEntries.length, skippedOwnCount },
        })

        return {
          approvedCount: approvedEntries.length,
          approvedIds,
          skippedOwnCount,
          entries: approvedEntries,
        }
      })

      if (outcome.error) {
        return res.status(outcome.errorStatus || 400).json({ error: outcome.error })
      }

      for (const entry of outcome.entries) {
        emit(
          'logbook.reviewed',
          {
            entry,
            decision: 'approved',
            userId: entry.userId,
            name: entry.internName,
            campus: entry.campus,
            campusId: entry.campusId,
          },
          { userId: entry.userId, campusId: entry.campusId },
        )
      }

      res.json({ ok: true, ...outcome })
    },
  )

  app.post(
    '/api/supervisor/logbooks/:id/review',
    requireAuth,
    requireRole('supervisor', 'campus_admin', 'programme_admin', 'admin'),
    async (req, res) => {
      const { id } = req.params
      const rawDecision = req.body?.decision || req.body?.status
      const normDecision = rawDecision ? String(rawDecision).trim().toLowerCase() : ''
      const decision = normDecision === 'needs_revision' ? 'revision' : normDecision
      const feedback = req.body?.feedback ? String(req.body.feedback).trim() : ''

      if (!['approved', 'revision'].includes(decision)) {
        return res.status(400).json({ error: "decision must be 'approved' or 'revision'." })
      }

      const nowISO = new Date().toISOString()
      const outcome = await withDb((db) => {
        const entry = (db.logbooks || []).find((e) => e.id === id)
        if (!entry) return { errorStatus: 404, error: 'Logbook entry not found.' }

        const scopeErr = assertTargetCampusAccess(db, req, entry.campusId || entry.campus)
        if (scopeErr) return scopeErr

        const sodErr = assertSeparationOfDuties(req, entry.userId, entry.personId, 'logbook review')
        if (sodErr) return sodErr

        entry.status = decision
        entry.feedback = feedback
        entry.reviewedById = req.user.id
        entry.reviewedBy = req.user.name
        entry.reviewedByEmail = req.user.email
        entry.reviewedAt = nowISO
        if (decision === 'approved') entry.signedOffAt = nowISO
        entry.updatedAt = nowISO

        addNotification(db, {
          userId: entry.userId,
          campusId: entry.campusId,
          type: 'logbook_reviewed',
          title: decision === 'approved' ? 'Logbook approved' : 'Logbook revision requested',
          body:
            decision === 'approved'
              ? `${req.user.name} approved "${entry.title}" (${entry.date}).`
              : `${req.user.name} requested revisions on "${entry.title}": ${feedback || 'Please update and resubmit.'}`,
          message:
            decision === 'approved'
              ? `${req.user.name} approved "${entry.title}" (${entry.date}).`
              : `${req.user.name} requested revisions on "${entry.title}".`,
          to: '/logbook',
          meta: { logbookId: entry.id, decision, feedback },
        })

        appendAuditLog(db, {
          actorId: req.user.id,
          actorName: req.user.name,
          actorEmail: req.user.email,
          actorRole: req.user.role,
          campusId: entry.campusId,
          action: decision === 'approved' ? 'logbook.approved' : 'logbook.revision_requested',
          category: 'Logbook',
          targetType: 'logbook',
          targetId: entry.id,
          reason: feedback || null,
          summary: `${req.user.name} marked logbook "${entry.title}" (${entry.internName}) as ${decision}`,
          details: { id: entry.id, decision, feedback },
        })

        return { entry }
      })

      if (outcome.error) {
        return res.status(outcome.errorStatus || 400).json({ error: outcome.error })
      }

      emit(
        'logbook.reviewed',
        {
          entry: outcome.entry,
          decision,
          userId: outcome.entry.userId,
          name: outcome.entry.internName,
          campus: outcome.entry.campus,
          campusId: outcome.entry.campusId,
        },
        { userId: outcome.entry.userId, campusId: outcome.entry.campusId },
      )

      res.json({ ok: true, entry: outcome.entry })
    },
  )

  /* ---------------- 3. Break / Lunch Tracking ---------------- */

  app.get('/api/me/breaks/today', requireAuth, (req, res) => {
    const db = loadDb()
    const todayISO = isoDate(new Date())
    res.json(resolveUserBreaksForDate(db, req.user.id, todayISO))
  })

  app.post('/api/me/breaks/start', requireAuth, async (req, res) => {
    const rawLabel = req.body?.label ? String(req.body.label).trim() : 'Lunch'
    const label = rawLabel ? rawLabel.slice(0, 40) : 'Lunch'
    const now = new Date()
    const todayISO = isoDate(now)

    const outcome = await withDb((db) => {
      const user = db.users.find((u) => u.id === req.user.id)
      const today = ensureUserToday(db, user, todayISO)

      if (today.status !== 'in') {
        return {
          errorStatus: 400,
          error:
            today.status === 'out'
              ? 'You have already checked out for today.'
              : 'Check in first before starting a break.',
        }
      }

      if (!db.breaksByUser || typeof db.breaksByUser !== 'object') db.breaksByUser = {}
      if (!Array.isArray(db.breaksByUser[user.id])) db.breaksByUser[user.id] = []

      const current = resolveUserBreaksForDate(db, user.id, todayISO)
      if (current.activeBreak) {
        return {
          errorStatus: 409,
          error: 'A break is already in progress. End it before starting another.',
        }
      }

      const brk = {
        id: `brk-${crypto.randomBytes(4).toString('hex')}`,
        userId: user.id,
        date: todayISO,
        label,
        startTime: timeStr(now.getHours(), now.getMinutes()),
        endTime: null,
        startedAt: now.toISOString(),
        endedAt: null,
        durationMinutes: 0,
      }
      db.breaksByUser[user.id].push(brk)
      today.activeBreak = brk

      appendAuditLog(db, {
        actorId: user.id,
        actorName: user.name,
        actorEmail: user.email,
        actorRole: user.role,
        campusId: user.campusId,
        action: 'break.started',
        category: 'Attendance',
        targetType: 'break',
        targetId: brk.id,
        summary: `${user.name} started ${label} break at ${brk.startTime}`,
        details: brk,
      })

      return {
        user,
        ...resolveUserBreaksForDate(db, user.id, todayISO),
      }
    })

    if (outcome.error) {
      return res.status(outcome.errorStatus || 400).json({ error: outcome.error })
    }

    emit(
      'break.updated',
      {
        action: 'started',
        userId: outcome.user.id,
        name: outcome.user.name,
        campus: outcome.user.campus,
        campusId: outcome.user.campusId,
        activeBreak: outcome.activeBreak,
        breaks: outcome.breaks,
        totalBreakMinutes: outcome.totalBreakMinutes,
      },
      { userId: outcome.user.id, campusId: outcome.user.campusId },
    )

    res.status(201).json({
      ok: true,
      activeBreak: outcome.activeBreak,
      breaks: outcome.breaks,
      totalBreakMinutes: outcome.totalBreakMinutes,
    })
  })

  app.post('/api/me/breaks/end', requireAuth, async (req, res) => {
    const now = new Date()
    const todayISO = isoDate(now)

    const outcome = await withDb((db) => {
      const user = db.users.find((u) => u.id === req.user.id)
      const today = ensureUserToday(db, user, todayISO)
      if (!db.breaksByUser || typeof db.breaksByUser !== 'object') db.breaksByUser = {}
      const list = db.breaksByUser[user.id] || []
      const active = list.find((b) => b.date === todayISO && !b.endedAt)

      if (!active) {
        return { errorStatus: 400, error: 'No active break in progress.' }
      }

      const startedMs = new Date(active.startedAt).getTime()
      const elapsedMins = Number.isFinite(startedMs)
        ? Math.max(1, Math.round((now.getTime() - startedMs) / 60000))
        : 1

      active.endTime = timeStr(now.getHours(), now.getMinutes())
      active.endedAt = now.toISOString()
      active.durationMinutes = elapsedMins

      const summary = resolveUserBreaksForDate(db, user.id, todayISO)
      today.activeBreak = null
      today.breakMinutes = summary.totalBreakMinutes

      const recs = db.recordsByUser?.[user.id] || []
      const todayRec = recs.find((r) => r.date === todayISO)
      if (todayRec) {
        todayRec.breakMinutes = summary.totalBreakMinutes
        if (todayRec.in && todayRec.out) {
          const cfg = getEffectiveConfig(db, user.campusId)
          const gross = durationMinutes(todayRec.in, todayRec.out, Boolean(cfg.crossMidnight))
          todayRec.grossWorkedMinutes = gross
          todayRec.workedMinutes = Math.max(0, gross - summary.totalBreakMinutes)
        }
      }

      appendAuditLog(db, {
        actorId: user.id,
        actorName: user.name,
        actorEmail: user.email,
        actorRole: user.role,
        campusId: user.campusId,
        action: 'break.ended',
        category: 'Attendance',
        targetType: 'break',
        targetId: active.id,
        summary: `${user.name} ended ${active.label} break (${elapsedMins} min, total ${summary.totalBreakMinutes} min today)`,
        details: { breakEntry: active, totalBreakMinutes: summary.totalBreakMinutes },
      })

      return {
        user,
        endedBreak: active,
        breaks: summary.breaks,
        totalBreakMinutes: summary.totalBreakMinutes,
      }
    })

    if (outcome.error) {
      return res.status(outcome.errorStatus || 400).json({ error: outcome.error })
    }

    emit(
      'break.updated',
      {
        action: 'ended',
        userId: outcome.user.id,
        name: outcome.user.name,
        campus: outcome.user.campus,
        campusId: outcome.user.campusId,
        activeBreak: null,
        breakEntry: outcome.endedBreak,
        breaks: outcome.breaks,
        totalBreakMinutes: outcome.totalBreakMinutes,
      },
      { userId: outcome.user.id, campusId: outcome.user.campusId },
    )

    res.json({
      ok: true,
      activeBreak: null,
      break: outcome.endedBreak,
      breaks: outcome.breaks,
      totalBreakMinutes: outcome.totalBreakMinutes,
    })
  })

  /* ---------------- 4. Streaks, Milestones & Predictive At-Risk Analytics ---------------- */

  app.get('/api/me/insights', requireAuth, (req, res) => {
    const db = loadDb()
    const user = (db.users || []).find((u) => u.id === req.user.id)
    const records = db.recordsByUser?.[user.id] || []
    const { currentStreak, bestStreak } = computeStreaks(records)
    const metrics = computeUserHoursAndAttendance(db, user)
    const requiredHours = Math.max(1, Number(db.systemConfig?.requiredHours ?? 160) || 160)
    const progressPct = Math.min(100, Math.round((metrics.totalHours / requiredHours) * 100))

    const milestones = [25, 50, 75, 100].map((pct) => {
      const hoursRequired = Math.round(((requiredHours * pct) / 100) * 10) / 10
      return {
        pct,
        hoursRequired,
        reached: metrics.totalHours >= hoursRequired,
      }
    })
    const nextUnreached = milestones.find((m) => !m.reached) || null
    const nextMilestone = nextUnreached
      ? {
          ...nextUnreached,
          remainingHours: Math.max(
            0,
            Math.round((nextUnreached.hoursRequired - metrics.totalHours) * 10) / 10,
          ),
        }
      : null

    const existingCert = (db.certificates || []).find((c) => c.userId === user.id) || null
    const certificateEligible = metrics.totalHours >= requiredHours

    res.json({
      currentStreak,
      bestStreak,
      punctualityPct: metrics.punctualityPct,
      totalHoursWorked: metrics.totalHours,
      requiredHours,
      progressPct,
      nextMilestone,
      milestones,
      certificateEligible,
      certificateCode: existingCert?.code || null,
    })
  })

  app.get(
    '/api/supervisor/analytics',
    requireAuth,
    requireRole('supervisor', 'campus_admin', 'programme_admin', 'admin', 'auditor'),
    (req, res) => {
      const db = loadDb()
      const scope = resolveScopedCampus(db, req, req.query.campus || null)
      if (scope.error) return res.status(scope.errorStatus).json({ error: scope.error })

      const now = new Date()
      const todayISO = isoDate(now)
      const requiredHours = Math.max(1, Number(db.systemConfig?.requiredHours ?? 160) || 160)

      const scopedRoster = (db.roster || []).filter((p) => {
        if (!scope.campusSlug) return true
        return p.campusId === scope.campusSlug
      })

      const rosterUsers = scopedRoster.map((p) => ({
        row: p,
        user:
          (db.users || []).find((u) => (p.userId && u.id === p.userId) || u.rosterId === p.id) ||
          null,
      }))

      // 14-day attendance trend (oldest -> newest)
      const trends14d = []
      for (let offset = 13; offset >= 0; offset--) {
        const d = new Date(now)
        d.setDate(now.getDate() - offset)
        const dateISO = isoDate(d)
        const label = d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })
        let present = 0
        let late = 0
        let absent = 0

        for (const { row, user } of rosterUsers) {
          const recs = user ? db.recordsByUser?.[user.id] || [] : []
          const rec = recs.find((r) => r.date === dateISO)
          if (rec) {
            if (rec.status === 'present' || rec.status === 'half-day') present += 1
            else if (rec.status === 'late') late += 1
            else if (rec.status === 'absent') absent += 1
          } else if (dateISO === todayISO) {
            if (row.status === 'present' || row.status === 'half-day') present += 1
            else if (row.status === 'late') late += 1
            else if (row.status === 'absent') absent += 1
          }
        }

        const total = present + late + absent
        const rate = total > 0 ? Math.round(((present + late) / total) * 100) : 0
        trends14d.push({ date: dateISO, label, present, late, absent, rate })
      }

      // Campus punctuality breakdown
      const campusesInScope = scope.campusSlug
        ? (db.campuses || []).filter((c) => c.slug === scope.campusSlug)
        : db.campuses || []

      const campusPunctuality = campusesInScope.map((c) => {
        const campusMembers = (db.roster || []).filter(
          (r) => r.campusId === c.slug || r.campus === c.name,
        )
        let onTime = 0
        let attended = 0
        let absent = 0
        let totalMins = 0

        for (const m of campusMembers) {
          const u = (db.users || []).find((usr) => usr.id === m.userId || usr.rosterId === m.id)
          if (!u) continue
          const stats = computeUserHoursAndAttendance(db, u)
          onTime += stats.onTimeCount
          attended += stats.attendedCount
          absent += stats.absentCount
          totalMins += stats.totalMinutes
        }

        const nonExcused = attended + absent
        const onTimePct = attended > 0 ? Math.round((onTime / attended) * 100) : 100
        const attendancePct = nonExcused > 0 ? Math.round((attended / nonExcused) * 100) : 100
        return {
          campus: c.name,
          campusId: c.slug,
          total: campusMembers.length,
          onTimePct,
          attendancePct,
          onTimeRate: onTimePct,
          attendanceRate: attendancePct,
          avgHours:
            campusMembers.length > 0
              ? Math.round((totalMins / 60 / campusMembers.length) * 10) / 10
              : 0,
        }
      })

      // Mon-Sat weekday heatmap
      const weekdayBuckets = {
        Mon: { attended: 0, onTime: 0, absent: 0 },
        Tue: { attended: 0, onTime: 0, absent: 0 },
        Wed: { attended: 0, onTime: 0, absent: 0 },
        Thu: { attended: 0, onTime: 0, absent: 0 },
        Fri: { attended: 0, onTime: 0, absent: 0 },
        Sat: { attended: 0, onTime: 0, absent: 0 },
      }

      for (const { user } of rosterUsers) {
        if (!user) continue
        for (const rec of db.recordsByUser?.[user.id] || []) {
          const dt = new Date(`${rec.date}T12:00:00Z`)
          if (Number.isNaN(dt.getTime())) continue
          const dayName = DAY_NAMES[dayIndex(dt)]
          const bucket = weekdayBuckets[dayName]
          if (!bucket) continue
          if (rec.status === 'present') {
            bucket.attended += 1
            bucket.onTime += 1
          } else if (rec.status === 'late' || rec.status === 'half-day') {
            bucket.attended += 1
          } else if (rec.status === 'absent') {
            bucket.absent += 1
          }
        }
      }

      const weekdayHeatmap = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map((day) => {
        const b = weekdayBuckets[day]
        const total = b.attended + b.absent
        const attendancePct = total > 0 ? Math.round((b.attended / total) * 100) : 0
        const onTimeRate = b.attended > 0 ? Math.round((b.onTime / b.attended) * 100) : 0
        return {
          day,
          attendancePct,
          attendanceRate: attendancePct,
          onTimeRate,
          count: b.attended,
        }
      })

      // Predictive At-Risk list
      const fourteenDaysAgo = new Date(now)
      fourteenDaysAgo.setDate(now.getDate() - 13)
      const fourteenDaysAgoISO = isoDate(fourteenDaysAgo)

      const atRisk = []
      for (const { row, user } of rosterUsers) {
        if (!user) continue
        const recs = db.recordsByUser?.[user.id] || []
        const stats = computeUserHoursAndAttendance(db, user)
        const recs14d = recs.filter((r) => r.date >= fourteenDaysAgoISO && r.date <= todayISO)
        const lateCount14d = recs14d.filter((r) => r.status === 'late').length
        const absentCount14d = recs14d.filter((r) => r.status === 'absent').length
        const logbookCount = (db.logbooks || []).filter(
          (lb) => lb.userId === user.id && lb.status !== 'draft',
        ).length

        const reasons = []
        if (stats.attendanceRate < 85 || absentCount14d >= 2) {
          reasons.push('shortfall')
        }
        if (lateCount14d >= 2) {
          reasons.push('repeated_late')
        }
        if (stats.totalHours < requiredHours * 0.45) {
          reasons.push('low_hours')
        }
        if (
          logbookCount === 0 &&
          (stats.attendanceRate < 92 || lateCount14d >= 2 || stats.totalHours < requiredHours * 0.5)
        ) {
          reasons.push('missing_logbooks')
        }

        if (reasons.length === 0) continue

        const riskLevel =
          reasons.length >= 2 || stats.attendanceRate < 75 || lateCount14d >= 3 ? 'high' : 'medium'

        atRisk.push({
          personId: row.id,
          userId: user.id,
          name: row.name,
          initials: row.initials,
          campus: row.campus,
          campusId: row.campusId,
          programme: row.programme,
          riskLevel,
          reasons,
          attendanceRate: stats.attendanceRate,
          lateCount14d,
          hoursWorked: stats.totalHours,
          logbookCount,
        })
      }

      atRisk.sort((a, b) => {
        if (a.riskLevel !== b.riskLevel) return a.riskLevel === 'high' ? -1 : 1
        if (b.reasons.length !== a.reasons.length) return b.reasons.length - a.reasons.length
        return a.attendanceRate - b.attendanceRate
      })

      const avgAttendanceRate =
        campusPunctuality.length > 0
          ? Math.round(
              campusPunctuality.reduce((acc, c) => acc + c.attendancePct, 0) /
                campusPunctuality.length,
            )
          : 0
      const onTimeRate =
        campusPunctuality.length > 0
          ? Math.round(
              campusPunctuality.reduce((acc, c) => acc + c.onTimePct, 0) /
                campusPunctuality.length,
            )
          : 0
      const avgHoursWorked =
        campusPunctuality.length > 0
          ? Math.round(
              (campusPunctuality.reduce((acc, c) => acc + c.avgHours, 0) /
                campusPunctuality.length) *
                10,
            ) / 10
          : 0

      res.json({
        trends14d,
        trend14d: trends14d,
        campusPunctuality,
        campusComparison: campusPunctuality,
        weekdayHeatmap,
        atRisk,
        summary: {
          rosterCount: scopedRoster.length,
          atRiskCount: atRisk.length,
          highRiskCount: atRisk.filter((x) => x.riskLevel === 'high').length,
          requiredHours,
          avgAttendanceRate,
          onTimeRate,
          avgHoursWorked,
        },
      })
    },
  )

  app.post(
    '/api/supervisor/analytics/nudge',
    requireAuth,
    requireRole('supervisor', 'campus_admin', 'programme_admin', 'admin'),
    async (req, res) => {
      const targetRef = req.body?.userId ? String(req.body.userId).trim() : ''
      const rawMsg = req.body?.message ? String(req.body.message).trim() : ''

      if (!targetRef) {
        return res.status(400).json({ error: 'userId is required.' })
      }

      const message =
        rawMsg ||
        'Friendly reminder from your supervisor to review your attendance pace and submit your daily logbook.'

      const outcome = await withDb((db) => {
        const { rosterRow, user } = findInternTarget(db, targetRef)
        const targetUser = user || (rosterRow ? db.users.find((u) => u.id === rosterRow.userId) : null)
        if (!targetUser) {
          return { errorStatus: 404, error: 'Intern not found.' }
        }

        const scopeErr = assertTargetCampusAccess(db, req, targetUser.campusId || targetUser.campus)
        if (scopeErr) return scopeErr

        const sodErr = assertSeparationOfDuties(req, targetUser.id, targetUser.rosterId, 'analytics nudge')
        if (sodErr) return sodErr

        const notification = addNotification(db, {
          userId: targetUser.id,
          campusId: targetUser.campusId,
          type: 'nudge',
          title: 'Supervisor check-in nudge',
          body: message,
          message,
          to: '/logbook',
          meta: {
            nudgedById: req.user.id,
            nudgedBy: req.user.name,
          },
        })

        appendAuditLog(db, {
          actorId: req.user.id,
          actorName: req.user.name,
          actorEmail: req.user.email,
          actorRole: req.user.role,
          campusId: targetUser.campusId,
          action: 'supervisor.analytics_nudge',
          category: 'Analytics',
          targetType: 'user',
          targetId: targetUser.id,
          summary: `${req.user.name} sent a check-in nudge to ${targetUser.name}`,
          details: { userId: targetUser.id, message, notificationId: notification.id },
        })

        return { notification }
      })

      if (outcome.error) {
        return res.status(outcome.errorStatus || 400).json({ error: outcome.error })
      }

      res.status(201).json({ ok: true, notification: outcome.notification })
    },
  )

  /* ---------------- 5. Verified Digital Certificate of Completion ---------------- */

  app.get('/api/me/certificate', requireAuth, async (req, res) => {
    const cert = await withDb((db) => {
      const user = db.users.find((u) => u.id === req.user.id)
      return upsertCertificateRecord(db, user)
    })

    res.json({
      code: cert.code,
      issuedAt: cert.issuedAt,
      internName: cert.internName,
      studentRef: cert.studentRef,
      campus: cert.campus,
      programme: cert.programme,
      totalHours: cert.totalHours,
      verifiedHours: cert.totalHours,
      requiredHours: cert.requiredHours,
      attendanceRate: cert.attendanceRate,
      eligible: cert.eligible,
      verifyUrl: cert.verifyUrl,
      status: cert.status,
    })
  })

  app.get(['/api/me/certificate.pdf', '/api/me/certificate/pdf'], requireAuth, async (req, res) => {
    const cert = await withDb((db) => {
      const user = db.users.find((u) => u.id === req.user.id)
      const saved = upsertCertificateRecord(db, user)
      appendAuditLog(db, {
        actorId: user.id,
        actorName: user.name,
        actorEmail: user.email,
        actorRole: user.role,
        campusId: user.campusId,
        action: 'certificate.issued',
        category: 'Certificate',
        targetType: 'certificate',
        targetId: saved.code,
        summary: `${user.name} generated Internship Completion Certificate PDF (${saved.code})`,
        details: {
          code: saved.code,
          totalHours: saved.totalHours,
          requiredHours: saved.requiredHours,
          attendanceRate: saved.attendanceRate,
        },
      })
      return saved
    })

    const pdfBuffer = await generateCertificatePdfBuffer(cert)
    res.setHeader('Content-Type', 'application/pdf')
    res.setHeader('Content-Disposition', `attachment; filename="IAS-Certificate-${cert.code}.pdf"`)
    res.send(pdfBuffer)
  })

  app.get(
    '/api/supervisor/interns/:id/certificate',
    requireAuth,
    requireRole('supervisor', 'campus_admin', 'programme_admin', 'admin', 'auditor'),
    async (req, res) => {
      const { id } = req.params
      const outcome = await withDb((db) => {
        const { rosterRow, user } = findInternTarget(db, id)
        if (!user && !rosterRow) {
          return { errorStatus: 404, error: 'Intern not found' }
        }
        const target = user || rosterRow
        const scopeErr = assertTargetCampusAccess(db, req, target.campusId || target.campus)
        if (scopeErr) return scopeErr

        const cert = user
          ? upsertCertificateRecord(db, user)
          : computeUserCertificateData(db, target)
        return { cert }
      })

      if (outcome.error) {
        return res.status(outcome.errorStatus || 400).json({ error: outcome.error })
      }
      const { cert } = outcome
      res.json({
        code: cert.code,
        issuedAt: cert.issuedAt,
        internName: cert.internName,
        studentRef: cert.studentRef,
        campus: cert.campus,
        programme: cert.programme,
        totalHours: cert.totalHours,
        verifiedHours: cert.totalHours,
        requiredHours: cert.requiredHours,
        attendanceRate: cert.attendanceRate,
        eligible: cert.eligible,
        verifyUrl: cert.verifyUrl,
        status: cert.status,
      })
    },
  )

  app.get(
    ['/api/supervisor/interns/:id/certificate.pdf', '/api/supervisor/interns/:id/certificate/pdf'],
    requireAuth,
    requireRole('supervisor', 'campus_admin', 'programme_admin', 'admin', 'auditor'),
    async (req, res) => {
      const { id } = req.params
      const outcome = await withDb((db) => {
        const { rosterRow, user } = findInternTarget(db, id)
        if (!user && !rosterRow) {
          return { errorStatus: 404, error: 'Intern not found' }
        }
        const target = user || rosterRow
        const scopeErr = assertTargetCampusAccess(db, req, target.campusId || target.campus)
        if (scopeErr) return scopeErr

        const cert = user
          ? upsertCertificateRecord(db, user)
          : upsertCertificateRecord(db, {
              id: target.id,
              rosterId: target.id,
              name: target.name,
              studentRef: target.studentRef,
              campus: target.campus,
              campusId: target.campusId,
              programme: target.programme,
            })

        appendAuditLog(db, {
          actorId: req.user.id,
          actorName: req.user.name,
          actorEmail: req.user.email,
          actorRole: req.user.role,
          campusId: cert.campusId,
          action: 'certificate.issued',
          category: 'Certificate',
          targetType: 'certificate',
          targetId: cert.code,
          summary: `${req.user.name} generated Internship Completion Certificate PDF (${cert.code}) for ${cert.internName}`,
          details: {
            code: cert.code,
            internUserId: cert.userId,
            totalHours: cert.totalHours,
            requiredHours: cert.requiredHours,
            attendanceRate: cert.attendanceRate,
          },
        })

        return { cert }
      })

      if (outcome.error) {
        return res.status(outcome.errorStatus || 400).json({ error: outcome.error })
      }

      const pdfBuffer = await generateCertificatePdfBuffer(outcome.cert)
      res.setHeader('Content-Type', 'application/pdf')
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="IAS-Certificate-${outcome.cert.code}.pdf"`,
      )
      res.send(pdfBuffer)
    },
  )

  // PUBLIC verification endpoint (no auth required)
  app.get('/api/certificates/verify/:code', (req, res) => {
    const db = loadDb()
    const cert = findCertificateByCode(db, req.params.code)
    if (!cert || cert.status === 'revoked') {
      return res.json({ valid: false })
    }

    res.json({
      valid: true,
      certificate: {
        code: cert.code,
        internName: cert.internName,
        studentRef: cert.studentRef,
        campus: cert.campus,
        programme: cert.programme,
        totalHours: cert.totalHours,
        verifiedHours: cert.totalHours,
        requiredHours: cert.requiredHours,
        attendanceRate: cert.attendanceRate,
        issuedAt: cert.issuedAt,
        status: 'verified',
      },
    })
  })

  /* ---------------- 6. Outbound Webhooks Management ---------------- */

  app.get(
    '/api/admin/webhooks',
    requireAuth,
    requireRole('programme_admin', 'admin', 'campus_admin', 'auditor'),
    (_req, res) => {
      const db = loadDb()
      res.json({ webhooks: db.webhooks || [] })
    },
  )

  app.post(
    '/api/admin/webhooks',
    requireAuth,
    requireRole('programme_admin', 'admin'),
    async (req, res) => {
      const {
        name,
        url,
        provider = 'custom',
        events = ['attendance.scan', 'exception.updated'],
        enabled = true,
      } = req.body || {}

      const cleanName = name ? String(name).trim() : ''
      const cleanUrl = url ? String(url).trim() : ''
      const cleanProvider = String(provider || 'custom').trim().toLowerCase()

      if (!cleanName) {
        return res.status(400).json({ error: 'Webhook name is required.' })
      }
      if (!/^https?:\/\/\S+/i.test(cleanUrl)) {
        return res.status(400).json({ error: 'Valid http:// or https:// webhook URL is required.' })
      }
      if (!VALID_WEBHOOK_PROVIDERS.includes(cleanProvider)) {
        return res
          .status(400)
          .json({ error: `Provider must be one of: ${VALID_WEBHOOK_PROVIDERS.join(', ')}` })
      }

      const cleanEvents = Array.isArray(events)
        ? [...new Set(events.map((e) => String(e).trim()).filter(Boolean))]
        : ['attendance.scan', 'exception.updated']

      const nowISO = new Date().toISOString()
      const outcome = await withDb((db) => {
        if (!Array.isArray(db.webhooks)) db.webhooks = []
        const webhook = {
          id: `wh-${crypto.randomBytes(4).toString('hex')}`,
          name: cleanName,
          url: cleanUrl,
          provider: cleanProvider,
          events: cleanEvents,
          enabled: Boolean(enabled),
          lastStatus: null,
          lastTriggeredAt: null,
          createdAt: nowISO,
          createdBy: req.user.email,
        }
        db.webhooks.unshift(webhook)

        appendAuditLog(db, {
          actorId: req.user.id,
          actorName: req.user.name,
          actorEmail: req.user.email,
          actorRole: req.user.role,
          action: 'webhook.created',
          category: 'Webhook',
          targetType: 'webhook',
          targetId: webhook.id,
          summary: `${req.user.name} configured ${cleanProvider} webhook "${cleanName}"`,
          details: { id: webhook.id, provider: cleanProvider, events: cleanEvents, enabled: webhook.enabled },
        })

        return { webhook }
      })

      res.status(201).json({ ok: true, webhook: outcome.webhook })
    },
  )

  app.patch(
    '/api/admin/webhooks/:id',
    requireAuth,
    requireRole('programme_admin', 'admin'),
    async (req, res) => {
      const { id } = req.params
      const patch = req.body || {}

      const outcome = await withDb((db) => {
        const webhook = (db.webhooks || []).find((w) => w.id === id)
        if (!webhook) return { errorStatus: 404, error: 'Webhook not found' }

        if (patch.name !== undefined && String(patch.name).trim()) {
          webhook.name = String(patch.name).trim()
        }
        if (patch.url !== undefined) {
          const cleanUrl = String(patch.url).trim()
          if (!/^https?:\/\/\S+/i.test(cleanUrl)) {
            return { errorStatus: 400, error: 'Valid http:// or https:// webhook URL is required.' }
          }
          webhook.url = cleanUrl
        }
        if (patch.provider !== undefined) {
          const cleanProvider = String(patch.provider).trim().toLowerCase()
          if (!VALID_WEBHOOK_PROVIDERS.includes(cleanProvider)) {
            return {
              errorStatus: 400,
              error: `Provider must be one of: ${VALID_WEBHOOK_PROVIDERS.join(', ')}`,
            }
          }
          webhook.provider = cleanProvider
        }
        if (Array.isArray(patch.events)) {
          webhook.events = [...new Set(patch.events.map((e) => String(e).trim()).filter(Boolean))]
        }
        if (typeof patch.enabled === 'boolean') {
          webhook.enabled = patch.enabled
        }
        webhook.updatedAt = new Date().toISOString()

        appendAuditLog(db, {
          actorId: req.user.id,
          actorName: req.user.name,
          actorEmail: req.user.email,
          actorRole: req.user.role,
          action: 'webhook.updated',
          category: 'Webhook',
          targetType: 'webhook',
          targetId: webhook.id,
          summary: `${req.user.name} updated webhook "${webhook.name}" (enabled=${webhook.enabled})`,
        })

        return { webhook }
      })

      if (outcome.error) {
        return res.status(outcome.errorStatus || 400).json({ error: outcome.error })
      }
      res.json({ ok: true, webhook: outcome.webhook })
    },
  )

  app.delete(
    '/api/admin/webhooks/:id',
    requireAuth,
    requireRole('programme_admin', 'admin'),
    async (req, res) => {
      const { id } = req.params
      const outcome = await withDb((db) => {
        const idx = (db.webhooks || []).findIndex((w) => w.id === id)
        if (idx === -1) return { errorStatus: 404, error: 'Webhook not found' }

        const [removed] = db.webhooks.splice(idx, 1)
        appendAuditLog(db, {
          actorId: req.user.id,
          actorName: req.user.name,
          actorEmail: req.user.email,
          actorRole: req.user.role,
          action: 'webhook.deleted',
          category: 'Webhook',
          targetType: 'webhook',
          targetId: removed.id,
          summary: `${req.user.name} deleted webhook "${removed.name}"`,
        })
        return { removed }
      })

      if (outcome.error) {
        return res.status(outcome.errorStatus || 404).json({ error: outcome.error })
      }
      res.json({ ok: true, id: outcome.removed.id })
    },
  )

  app.post(
    '/api/admin/webhooks/:id/test',
    requireAuth,
    requireRole('programme_admin', 'admin'),
    async (req, res) => {
      const { id } = req.params
      const dbSnap = loadDb()
      const target = (dbSnap.webhooks || []).find((w) => w.id === id)
      if (!target) {
        return res.status(404).json({ error: 'Webhook not found' })
      }

      const testData = {
        message: 'Test notification from Internship Attendance System',
        actor: req.user.name,
        campus: req.user.campus || 'All campuses',
        timestamp: new Date().toISOString(),
      }
      const delivery = await deliverWebhookRequest(target, 'webhook.test', testData)

      const updated = await withDb((db) => {
        const wh = (db.webhooks || []).find((w) => w.id === id)
        if (!wh) return null
        wh.lastStatus = delivery.lastStatus
        wh.lastTriggeredAt = delivery.lastTriggeredAt
        wh.lastHttpCode = delivery.statusCode

        appendAuditLog(db, {
          actorId: req.user.id,
          actorName: req.user.name,
          actorEmail: req.user.email,
          actorRole: req.user.role,
          action: 'webhook.tested',
          category: 'Webhook',
          targetType: 'webhook',
          targetId: wh.id,
          summary: `${req.user.name} tested webhook "${wh.name}": ${delivery.lastStatus}`,
          details: { status: delivery.lastStatus, simulated: delivery.simulated },
        })
        return wh
      })

      res.json({
        ok: true,
        delivered: delivery.delivered,
        simulated: delivery.simulated,
        statusCode: delivery.statusCode,
        lastStatus: delivery.lastStatus,
        lastTriggeredAt: delivery.lastTriggeredAt,
        payload: delivery.payload,
        webhook: updated,
      })
    },
  )
}
