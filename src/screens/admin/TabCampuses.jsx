import { useState } from 'react'
import { Badge, Button, Empty, Field, Sheet } from '../../components/ui.jsx'
import { Icon } from '../../components/icons.jsx'
import {
  HOLIDAY_TYPES,
  PROGRAMMES,
  createCampusRecord,
  createCohortRecord,
  createHolidayRecord,
  deleteHolidayRecord,
  importCohortInternsRecord,
  rotateCampusKioskKey,
  updateCampusRecord,
} from './adminApi.js'

const TIMEZONES = ['Africa/Kampala', 'Africa/Nairobi', 'Africa/Lagos', 'Africa/Accra', 'UTC', 'Europe/London']

function parseImportInput(rawText) {
  const trimmed = String(rawText || '').trim()
  if (!trimmed) return []
  if (trimmed.startsWith('[') || trimmed.startsWith('{')) {
    const parsed = JSON.parse(trimmed)
    const arr = Array.isArray(parsed) ? parsed : parsed.interns || parsed.users || []
    if (!Array.isArray(arr)) throw new Error('JSON must be an array of member objects.')
    return arr.map((r) => ({
      name: String(r.name || r.fullName || '').trim(),
      email: String(r.email || '').trim().toLowerCase(),
      phone: r.phone ? String(r.phone).trim() : '',
      studentRef: r.studentRef ? String(r.studentRef).trim() : '',
      programme: r.programme ? String(r.programme).trim() : 'Data & Analytics',
    }))
  }

  const lines = trimmed.split(/\r?\n/).filter((l) => l.trim().length > 0)
  if (lines.length === 0) return []
  const firstCols = lines[0].split(',').map((s) => s.trim().toLowerCase())
  const hasHeader = firstCols.includes('email') || firstCols.includes('name')
  const headers = hasHeader ? firstCols : ['name', 'email', 'phone', 'studentref', 'programme']
  const dataLines = hasHeader ? lines.slice(1) : lines

  return dataLines.map((line) => {
    const cols = line.split(',').map((s) => s.trim().replace(/^"|"$/g, ''))
    const row = {}
    headers.forEach((h, i) => {
      row[h] = cols[i] || ''
    })
    return {
      name: row.name || row.fullname || '',
      email: (row.email || '').toLowerCase(),
      phone: row.phone || '',
      studentRef: row.studentref || row.student_ref || row.memberid || row.member_id || row.ref || '',
      programme: row.programme || 'Data & Analytics',
    }
  })
}

export function TabCampuses({
  campuses,
  cohorts,
  holidays,
  access,
  store,
  onReload,
}) {
  const { isAuditor, isCampusAdmin, canWrite, canManageGlobal, campusScope, campusScopeId } = access

  // Campus modal state
  const [campusModal, setCampusModal] = useState(null) // null | { mode: 'create'|'edit', item? }
  const [campusForm, setCampusForm] = useState({
    name: '',
    code: '',
    timezone: 'Africa/Kampala',
    address: '',
    minDaysPerWeek: 2,
    crossMidnight: false,
    status: 'active',
  })
  const [campusSaving, setCampusSaving] = useState(false)
  const [campusErr, setCampusErr] = useState('')
  const [rotatingId, setRotatingId] = useState(null)
  const [issuedKeyBanner, setIssuedKeyBanner] = useState(null)

  // Cohort modal state
  const [cohortModalOpen, setCohortModalOpen] = useState(false)
  const [cohortForm, setCohortForm] = useState({
    name: '',
    campusId: campusScopeId || campuses[0]?.id || campuses[0]?.slug || '',
    programme: PROGRAMMES[0],
    startDate: new Date().toISOString().slice(0, 10),
    endDate: '',
  })
  const [cohortSaving, setCohortSaving] = useState(false)
  const [cohortErr, setCohortErr] = useState('')

  // Bulk import modal state
  const [importModalCohort, setImportModalCohort] = useState(null)
  const [importText, setImportText] = useState('')
  const [importErr, setImportErr] = useState('')
  const [importing, setImporting] = useState(false)

  // Holiday modal state
  const [holidayModalOpen, setHolidayModalOpen] = useState(false)
  const [holidayForm, setHolidayForm] = useState({
    campusId: isCampusAdmin ? (campusScopeId || campuses[0]?.id || campuses[0]?.slug || '') : 'all',
    date: new Date().toISOString().slice(0, 10),
    name: '',
    type: 'public_holiday',
  })
  const [holidaySaving, setHolidaySaving] = useState(false)
  const [holidayErr, setHolidayErr] = useState('')
  const [deletingHolidayId, setDeletingHolidayId] = useState(null)

  const openCreateCampus = () => {
    setCampusErr('')
    setCampusForm({
      name: '',
      code: '',
      timezone: 'Africa/Kampala',
      address: '',
      minDaysPerWeek: 2,
      crossMidnight: false,
      status: 'active',
    })
    setCampusModal({ mode: 'create' })
  }

  const openEditCampus = (c) => {
    setCampusErr('')
    setCampusForm({
      name: c.name || '',
      code: c.code || c.slug || '',
      timezone: c.timezone || 'Africa/Kampala',
      address: c.address || c.entrance || '',
      minDaysPerWeek: c.minDaysPerWeek ?? 2,
      crossMidnight: Boolean(c.crossMidnight),
      status: c.status || 'active',
    })
    setCampusModal({ mode: 'edit', item: c })
  }

  const submitCampus = async (e) => {
    e?.preventDefault()
    if (!campusForm.name.trim() || !campusForm.code.trim()) {
      setCampusErr('Project location name and code are required.')
      return
    }
    setCampusSaving(true)
    setCampusErr('')
    try {
      const payload = {
        ...campusForm,
        name: campusForm.name.trim(),
        code: campusForm.code.trim().toUpperCase(),
        minDaysPerWeek: Number(campusForm.minDaysPerWeek) || 2,
      }
      if (campusModal.mode === 'create') {
        await createCampusRecord(payload, store)
        store.showToast(`Created project location ${payload.name}`)
      } else {
        const id = campusModal.item.id || campusModal.item.slug
        await updateCampusRecord(id, payload, store)
        store.showToast(`Updated project location ${payload.name}`)
      }
      setCampusModal(null)
      await onReload()
    } catch (err) {
      setCampusErr(err?.message || 'Could not save project location.')
    } finally {
      setCampusSaving(false)
    }
  }

  const handleRotateKiosk = async (c) => {
    const cid = c.id || c.slug
    setRotatingId(cid)
    try {
      const res = await rotateCampusKioskKey(cid, store)
      const key = res?.kioskKey || res?.apiKey || res?.credential || res?.secret || res?.key || 'kiosk-key-issued'
      setIssuedKeyBanner({
        campusName: c.name,
        kioskKey: key,
        kioskId: res?.kioskId || cid,
        rotatedAt: res?.rotatedAt || new Date().toISOString(),
      })
      store.showToast(`Issued new kiosk key for ${c.name}`)
      await onReload()
    } catch (err) {
      store.showToast(err?.message || `Failed to rotate kiosk key for ${c.name}`)
    } finally {
      setRotatingId(null)
    }
  }

  const openCreateCohort = () => {
    setCohortErr('')
    setCohortForm({
      name: '',
      campusId: campusScopeId || campuses[0]?.id || campuses[0]?.slug || '',
      programme: PROGRAMMES[0],
      startDate: new Date().toISOString().slice(0, 10),
      endDate: '',
    })
    setCohortModalOpen(true)
  }

  const submitCohort = async (e) => {
    e?.preventDefault()
    if (!cohortForm.name.trim() || !cohortForm.campusId) {
      setCohortErr('Project team name and project location are required.')
      return
    }
    setCohortSaving(true)
    setCohortErr('')
    try {
      await createCohortRecord(
        {
          ...cohortForm,
          name: cohortForm.name.trim(),
        },
        store,
      )
      setCohortModalOpen(false)
      store.showToast(`Created project team ${cohortForm.name.trim()}`)
      await onReload()
    } catch (err) {
      setCohortErr(err?.message || 'Could not create project team.')
    } finally {
      setCohortSaving(false)
    }
  }

  const handleFileUpload = (e) => {
    const file = e.target.files?.[0]
    if (!file) return
    const reader = new FileReader()
    reader.onload = () => {
      setImportText(String(reader.result || ''))
      setImportErr('')
    }
    reader.readAsText(file)
  }

  const parsedImportPreview = (() => {
    try {
      const rows = parseImportInput(importText)
      return { rows, error: '' }
    } catch (err) {
      return { rows: [], error: err.message }
    }
  })()

  const submitImport = async (e) => {
    e?.preventDefault()
    if (parsedImportPreview.error) {
      setImportErr(parsedImportPreview.error)
      return
    }
    const validRows = parsedImportPreview.rows.filter((r) => r.email && r.name)
    if (validRows.length === 0) {
      setImportErr('Provide at least one row with name and email.')
      return
    }
    setImporting(true)
    setImportErr('')
    try {
      const res = await importCohortInternsRecord(
        importModalCohort.id,
        { interns: validRows, rows: validRows },
        store,
      )
      const count = res?.importedCount ?? res?.created ?? validRows.length
      setImportModalCohort(null)
      setImportText('')
      store.showToast(`Imported ${count} member(s) into ${importModalCohort.name}`)
      await onReload()
    } catch (err) {
      setImportErr(err?.message || 'Bulk import failed.')
    } finally {
      setImporting(false)
    }
  }

  const openCreateHoliday = () => {
    setHolidayErr('')
    setHolidayForm({
      campusId: isCampusAdmin ? (campusScopeId || campuses[0]?.id || campuses[0]?.slug || '') : 'all',
      date: new Date().toISOString().slice(0, 10),
      name: '',
      type: 'public_holiday',
    })
    setHolidayModalOpen(true)
  }

  const submitHoliday = async (e) => {
    e?.preventDefault()
    if (!holidayForm.date || !holidayForm.name.trim()) {
      setHolidayErr('Date and holiday/closure name are required.')
      return
    }
    setHolidaySaving(true)
    setHolidayErr('')
    try {
      await createHolidayRecord(
        {
          ...holidayForm,
          name: holidayForm.name.trim(),
        },
        store,
      )
      setHolidayModalOpen(false)
      store.showToast(`Added closed day: ${holidayForm.name.trim()}`)
      await onReload()
    } catch (err) {
      setHolidayErr(err?.message || 'Could not add holiday.')
    } finally {
      setHolidaySaving(false)
    }
  }

  const handleDeleteHoliday = async (h) => {
    setDeletingHolidayId(h.id)
    try {
      await deleteHolidayRecord(h.id, store)
      store.showToast(`Removed ${h.name}`)
      await onReload()
    } catch (err) {
      store.showToast(err?.message || 'Could not delete holiday.')
    } finally {
      setDeletingHolidayId(null)
    }
  }

  const campusNameFor = (cid) => {
    if (!cid || cid === 'all') return 'All Project Locations'
    const found = campuses.find((c) => c.id === cid || c.slug === cid || c.name === cid)
    return found ? found.name : cid
  }

  return (
    <div className="stack stack-24">
      {issuedKeyBanner && (
        <div className="card" style={{ borderColor: 'var(--teal-600)', background: 'var(--teal-100)' }}>
          <div className="row between" style={{ flexWrap: 'wrap', gap: 12 }}>
            <div>
              <div className="eyebrow" style={{ color: 'var(--teal-600)' }}>
                New Location-Scoped Kiosk Credential Issued
              </div>
              <div className="body strong mt-4">
                {issuedKeyBanner.campusName} ({issuedKeyBanner.kioskId})
              </div>
              <div className="mono mt-8" style={{ fontSize: 15, wordBreak: 'break-all', color: 'var(--ink-900)' }}>
                {issuedKeyBanner.kioskKey}
              </div>
              <div className="caption muted mt-4">
                Copy and store this key on the project location display device now. Rotating invalidates the previous key.
              </div>
            </div>
            <div className="row row-8">
              <Button
                variant="secondary"
                onClick={() => {
                  navigator.clipboard?.writeText(issuedKeyBanner.kioskKey)
                  store.showToast('Kiosk key copied to clipboard')
                }}
              >
                Copy key
              </Button>
              <Button variant="ghost" onClick={() => setIssuedKeyBanner(null)}>
                Dismiss
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* ---------------- Campuses ---------------- */}
      <section className="stack stack-12">
        <div className="row between" style={{ flexWrap: 'wrap', gap: 12 }}>
          <div>
            <h2 className="subheading">Project Locations &amp; Kiosk Credentials</h2>
            <p className="caption muted mt-4">
              Manage physical project locations, attendance policies, cross-midnight shifts, and scoped kiosk keys.
            </p>
          </div>
          {canManageGlobal && !isAuditor && (
            <Button onClick={openCreateCampus} style={{ height: 40 }}>
              <Icon name="plus" size={16} />
              Add project location
            </Button>
          )}
        </div>

        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>Project Location</th>
                <th>Code</th>
                <th>Timezone</th>
                <th className="num">Min Days/Wk</th>
                <th>Cross-Midnight</th>
                <th>Status</th>
                {!isAuditor && <th style={{ textAlign: 'right' }}>Actions</th>}
              </tr>
            </thead>
            <tbody>
              {campuses.length === 0 ? (
                <tr>
                  <td colSpan={isAuditor ? 6 : 7}>
                    <Empty
                      icon="monitor"
                      title="No project locations configured yet"
                      body="Add your first Project Location above."
                    />
                  </td>
                </tr>
              ) : (
                campuses.map((c) => {
                  const cid = c.id || c.slug
                  const active = (c.status || 'active').toLowerCase() === 'active'
                  return (
                    <tr key={cid}>
                      <td>
                        <div className="strong">{c.name}</div>
                        <div className="caption muted">{c.address || c.entrance || '—'}</div>
                      </td>
                      <td className="mono-sm">{c.code || (c.slug || '').toUpperCase()}</td>
                      <td className="mono-sm muted">{c.timezone || 'Africa/Kampala'}</td>
                      <td className="num">{c.minDaysPerWeek ?? 2}</td>
                      <td>
                        <Badge status={c.crossMidnight ? 'late' : 'manual'}>
                          {c.crossMidnight ? 'Enabled' : 'Same-day'}
                        </Badge>
                      </td>
                      <td>
                        <Badge status={active ? 'present' : 'absent'}>
                          {active ? 'Active' : 'Inactive'}
                        </Badge>
                      </td>
                      {!isAuditor && (
                        <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                          <div className="row row-8" style={{ justifyContent: 'flex-end' }}>
                            {canWrite && (
                              <button className="text-btn" onClick={() => openEditCampus(c)}>
                                Edit
                              </button>
                            )}
                            {canWrite && (
                              <Button
                                variant="secondary"
                                onClick={() => handleRotateKiosk(c)}
                                loading={rotatingId === cid}
                                style={{ height: 32, padding: '0 10px', fontSize: 12 }}
                              >
                                <Icon name="qr" size={14} />
                                Issue / Rotate Kiosk Key
                              </Button>
                            )}
                          </div>
                        </td>
                      )}
                    </tr>
                  )
                })
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* ---------------- Cohorts ---------------- */}
      <section className="stack stack-12">
        <div className="row between" style={{ flexWrap: 'wrap', gap: 12 }}>
          <div>
            <h2 className="subheading">Project Teams &amp; Bulk Member Import</h2>
            <p className="caption muted mt-4">
              Organize project intakes by project location and programme, or bulk-import members via CSV/JSON.
            </p>
          </div>
          {canWrite && !isAuditor && (
            <Button onClick={openCreateCohort} style={{ height: 40 }}>
              <Icon name="plus" size={16} />
              Create project team
            </Button>
          )}
        </div>

        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>Project Team Name</th>
                <th>Project Location</th>
                <th>Programme</th>
                <th>Start Date</th>
                <th>End Date</th>
                <th className="num">Members</th>
                {!isAuditor && <th style={{ textAlign: 'right' }}>Actions</th>}
              </tr>
            </thead>
            <tbody>
              {cohorts.length === 0 ? (
                <tr>
                  <td colSpan={isAuditor ? 6 : 7}>
                    <Empty icon="users" title="No project teams yet" body="Create a project team to group and import members." />
                  </td>
                </tr>
              ) : (
                cohorts.map((co) => (
                  <tr key={co.id}>
                    <td className="strong">{co.name}</td>
                    <td>{campusNameFor(co.campusId || co.campus)}</td>
                    <td className="muted">{co.programme || 'All programmes'}</td>
                    <td className="mono-sm muted">{co.startDate || '—'}</td>
                    <td className="mono-sm muted">{co.endDate || '—'}</td>
                    <td className="num">{co.internCount ?? co.membersCount ?? 0}</td>
                    {!isAuditor && (
                      <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                        <Button
                          variant="secondary"
                          onClick={() => {
                            setImportText('')
                            setImportErr('')
                            setImportModalCohort(co)
                          }}
                          style={{ height: 32, padding: '0 10px', fontSize: 12 }}
                        >
                          <Icon name="plus" size={14} />
                          Import CSV/JSON
                        </Button>
                      </td>
                    )}
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* ---------------- Holidays & Closed Days ---------------- */}
      <section className="stack stack-12">
        <div className="row between" style={{ flexWrap: 'wrap', gap: 12 }}>
          <div>
            <h2 className="subheading">Holidays &amp; Closed Days</h2>
            <p className="caption muted mt-4">
              Expected attendance is automatically waived on location-specific or all-location closed days.
            </p>
          </div>
          {canWrite && !isAuditor && (
            <Button onClick={openCreateHoliday} style={{ height: 40 }}>
              <Icon name="calendar" size={16} />
              Add holiday / closure
            </Button>
          )}
        </div>

        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>Date</th>
                <th>Name</th>
                <th>Type</th>
                <th>Scope</th>
                {!isAuditor && <th style={{ textAlign: 'right' }}>Action</th>}
              </tr>
            </thead>
            <tbody>
              {holidays.length === 0 ? (
                <tr>
                  <td colSpan={isAuditor ? 4 : 5}>
                    <Empty icon="calendar" title="No holidays or closures" body="Add public holidays or project location maintenance closures." />
                  </td>
                </tr>
              ) : (
                holidays.map((h) => (
                  <tr key={h.id}>
                    <td className="mono-sm">{h.date}</td>
                    <td className="strong">{h.name}</td>
                    <td>
                      <Badge status="excused">
                        {HOLIDAY_TYPES.find((t) => t.value === h.type)?.label || h.type || 'Closure'}
                      </Badge>
                    </td>
                    <td className="muted">{campusNameFor(h.campusId || h.campus)}</td>
                    {!isAuditor && (
                      <td style={{ textAlign: 'right' }}>
                        <button
                          className="text-btn"
                          style={{ color: 'var(--danger)' }}
                          disabled={deletingHolidayId === h.id}
                          onClick={() => handleDeleteHoliday(h)}
                        >
                          {deletingHolidayId === h.id ? 'Deleting…' : 'Delete'}
                        </button>
                      </td>
                    )}
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* ---------------- Campus Create/Edit Sheet ---------------- */}
      {campusModal && (
        <Sheet
          title={campusModal.mode === 'create' ? 'Add Project Location' : `Edit ${campusModal.item.name}`}
          onClose={() => setCampusModal(null)}
          footer={
            <>
              <Button variant="ghost" onClick={() => setCampusModal(null)}>
                Cancel
              </Button>
              <Button onClick={submitCampus} loading={campusSaving}>
                {campusModal.mode === 'create' ? 'Create project location' : 'Save changes'}
              </Button>
            </>
          }
        >
          <form className="stack stack-16" onSubmit={submitCampus}>
            <div className="row row-12">
              <div className="grow">
                <Field label="Project location name" id="camp-name" error={campusErr}>
                  <input
                    id="camp-name"
                    className="input"
                    placeholder="e.g. Head Office"
                    value={campusForm.name}
                    onChange={(e) => setCampusForm((f) => ({ ...f, name: e.target.value }))}
                  />
                </Field>
              </div>
              <div style={{ width: 130 }}>
                <Field label="Code" id="camp-code">
                  <input
                    id="camp-code"
                    className="input mono-sm"
                    placeholder="KLA-01"
                    value={campusForm.code}
                    onChange={(e) => setCampusForm((f) => ({ ...f, code: e.target.value }))}
                  />
                </Field>
              </div>
            </div>

            <Field label="Address / Entrance" id="camp-addr">
              <input
                id="camp-addr"
                className="input"
                placeholder="Main entrance, Head Office"
                value={campusForm.address}
                onChange={(e) => setCampusForm((f) => ({ ...f, address: e.target.value }))}
              />
            </Field>

            <div className="row row-12">
              <div className="grow">
                <Field label="Timezone" id="camp-tz">
                  <select
                    id="camp-tz"
                    className="select"
                    value={campusForm.timezone}
                    onChange={(e) => setCampusForm((f) => ({ ...f, timezone: e.target.value }))}
                  >
                    {TIMEZONES.map((tz) => (
                      <option key={tz} value={tz}>
                        {tz}
                      </option>
                    ))}
                  </select>
                </Field>
              </div>
              <div style={{ width: 130 }}>
                <Field label="Min days / wk" id="camp-min-days">
                  <input
                    id="camp-min-days"
                    type="number"
                    min={1}
                    max={6}
                    className="input"
                    value={campusForm.minDaysPerWeek}
                    onChange={(e) => setCampusForm((f) => ({ ...f, minDaysPerWeek: e.target.value }))}
                  />
                </Field>
              </div>
            </div>

            <div className="row row-12">
              <div className="grow">
                <Field label="Status" id="camp-status">
                  <select
                    id="camp-status"
                    className="select"
                    value={campusForm.status}
                    onChange={(e) => setCampusForm((f) => ({ ...f, status: e.target.value }))}
                  >
                    <option value="active">Active</option>
                    <option value="inactive">Inactive</option>
                  </select>
                </Field>
              </div>
            </div>

            <label className="row row-8" style={{ cursor: 'pointer' }}>
              <input
                type="checkbox"
                checked={campusForm.crossMidnight}
                onChange={(e) => setCampusForm((f) => ({ ...f, crossMidnight: e.target.checked }))}
              />
              <span className="body">Allow cross-midnight shifts</span>
            </label>
          </form>
        </Sheet>
      )}

      {/* ---------------- Create Cohort Sheet ---------------- */}
      {cohortModalOpen && (
        <Sheet
          title="Create Project Team"
          onClose={() => setCohortModalOpen(false)}
          footer={
            <>
              <Button variant="ghost" onClick={() => setCohortModalOpen(false)}>
                Cancel
              </Button>
              <Button onClick={submitCohort} loading={cohortSaving}>
                Create project team
              </Button>
            </>
          }
        >
          <form className="stack stack-16" onSubmit={submitCohort}>
            <Field label="Project team name" id="coh-name" error={cohortErr}>
              <input
                id="coh-name"
                className="input"
                placeholder="e.g. 2026 Q4 Engineering Intake"
                value={cohortForm.name}
                onChange={(e) => setCohortForm((f) => ({ ...f, name: e.target.value }))}
              />
            </Field>
            <div className="row row-12">
              <div className="grow">
                <Field label="Project Location" id="coh-campus">
                  <select
                    id="coh-campus"
                    className="select"
                    disabled={isCampusAdmin}
                    value={cohortForm.campusId}
                    onChange={(e) => setCohortForm((f) => ({ ...f, campusId: e.target.value }))}
                  >
                    {campuses.map((c) => (
                      <option key={c.id || c.slug} value={c.id || c.slug}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </Field>
              </div>
              <div className="grow">
                <Field label="Programme" id="coh-prog">
                  <select
                    id="coh-prog"
                    className="select"
                    value={cohortForm.programme}
                    onChange={(e) => setCohortForm((f) => ({ ...f, programme: e.target.value }))}
                  >
                    {PROGRAMMES.map((p) => (
                      <option key={p} value={p}>
                        {p}
                      </option>
                    ))}
                  </select>
                </Field>
              </div>
            </div>
            <div className="row row-12">
              <div className="grow">
                <Field label="Start date" id="coh-start">
                  <input
                    id="coh-start"
                    type="date"
                    className="input"
                    value={cohortForm.startDate}
                    onChange={(e) => setCohortForm((f) => ({ ...f, startDate: e.target.value }))}
                  />
                </Field>
              </div>
              <div className="grow">
                <Field label="End date" id="coh-end">
                  <input
                    id="coh-end"
                    type="date"
                    className="input"
                    value={cohortForm.endDate}
                    onChange={(e) => setCohortForm((f) => ({ ...f, endDate: e.target.value }))}
                  />
                </Field>
              </div>
            </div>
          </form>
        </Sheet>
      )}

      {/* ---------------- Bulk CSV/JSON Import Sheet ---------------- */}
      {importModalCohort && (
        <Sheet
          title={`Bulk Import Members · ${importModalCohort.name}`}
          onClose={() => setImportModalCohort(null)}
          footer={
            <>
              <Button variant="ghost" onClick={() => setImportModalCohort(null)}>
                Cancel
              </Button>
              <Button onClick={submitImport} loading={importing}>
                Import {parsedImportPreview.rows.length || 0} member(s)
              </Button>
            </>
          }
        >
          <form className="stack stack-16" onSubmit={submitImport}>
            <Field
              label="Upload CSV or JSON file"
              id="imp-file"
              hint="CSV columns: name,email,phone,memberId,programme — or JSON array of objects."
            >
              <input id="imp-file" type="file" accept=".csv,.json,.txt" onChange={handleFileUpload} />
            </Field>
            <Field
              label="Paste CSV or JSON payload"
              id="imp-text"
              error={importErr || parsedImportPreview.error}
            >
              <textarea
                id="imp-text"
                className="textarea mono-sm"
                rows={7}
                placeholder={'name,email,phone,memberId,programme\nKemi Ade,kemi@example.com,+2348000000001,MEM-204,Engineering'}
                value={importText}
                onChange={(e) => {
                  setImportText(e.target.value)
                  setImportErr('')
                }}
              />
            </Field>
            {parsedImportPreview.rows.length > 0 && !parsedImportPreview.error && (
              <div className="inline-note inline-note--info">
                <Icon name="check" size={16} />
                Ready to import {parsedImportPreview.rows.length} member record(s) into {importModalCohort.name}.
              </div>
            )}
          </form>
        </Sheet>
      )}

      {/* ---------------- Add Holiday Sheet ---------------- */}
      {holidayModalOpen && (
        <Sheet
          title="Add Holiday / Closed Day"
          onClose={() => setHolidayModalOpen(false)}
          footer={
            <>
              <Button variant="ghost" onClick={() => setHolidayModalOpen(false)}>
                Cancel
              </Button>
              <Button onClick={submitHoliday} loading={holidaySaving}>
                Save closed day
              </Button>
            </>
          }
        >
          <form className="stack stack-16" onSubmit={submitHoliday}>
            <Field label="Scope (Project Location)" id="hol-campus">
              <select
                id="hol-campus"
                className="select"
                disabled={isCampusAdmin}
                value={holidayForm.campusId}
                onChange={(e) => setHolidayForm((f) => ({ ...f, campusId: e.target.value }))}
              >
                {!isCampusAdmin && <option value="all">All Project Locations</option>}
                {campuses.map((c) => (
                  <option key={c.id || c.slug} value={c.id || c.slug}>
                    {c.name}
                  </option>
                ))}
              </select>
            </Field>
            <div className="row row-12">
              <div className="grow">
                <Field label="Date" id="hol-date">
                  <input
                    id="hol-date"
                    type="date"
                    className="input"
                    value={holidayForm.date}
                    onChange={(e) => setHolidayForm((f) => ({ ...f, date: e.target.value }))}
                  />
                </Field>
              </div>
              <div className="grow">
                <Field label="Type" id="hol-type">
                  <select
                    id="hol-type"
                    className="select"
                    value={holidayForm.type}
                    onChange={(e) => setHolidayForm((f) => ({ ...f, type: e.target.value }))}
                  >
                    {HOLIDAY_TYPES.map((t) => (
                      <option key={t.value} value={t.value}>
                        {t.label}
                      </option>
                    ))}
                  </select>
                </Field>
              </div>
            </div>
            <Field label="Holiday / Closure name" id="hol-name" error={holidayErr}>
              <input
                id="hol-name"
                className="input"
                placeholder="e.g. Workers Day"
                value={holidayForm.name}
                onChange={(e) => setHolidayForm((f) => ({ ...f, name: e.target.value }))}
              />
            </Field>
          </form>
        </Sheet>
      )}
    </div>
  )
}
