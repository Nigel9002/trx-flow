import { useEffect, useMemo, useRef, useState } from 'react'
import { onAuthStateChanged, sendPasswordResetEmail, signInWithEmailAndPassword, signOut } from 'firebase/auth'
import { doc, getDoc, onSnapshot } from 'firebase/firestore'
import { auth, db, firebaseEnabled } from './firebase'
import './TrxFlowEnhancements.css'
import {
  archiveAmendment, archivePaymentRecord, createAccount, createAmendment, createConversation,
  createPaymentRecord, createTask, dateLabel, deleteConversationMessage,
  downloadCsv, getWorkspaceResetStatus, listReportData, markNotificationRead, markPresence,
  permanentlyDeleteAllChats, recordReportExport, resetWorkspaceData, restoreWorkspaceData,
  resubmitPaymentCorrection, reviewAmendment, reviewPayment, saveOrganizationSettings, sendConversationMessage,
  subscribeToCollection, subscribeToMessages, subscribeToOrganizationSettings, updateAccount,
  updateTaskStatus, updateUserStatus,
} from './services/data'
import {
  LayoutDashboard, Users, Building2, ReceiptText, ClipboardCheck,
  MessageSquare, FileText, Settings, Activity, Search, Sun, Moon,
  Plus, ArrowUpRight, MoreHorizontal, CheckCircle2, Clock3,
  X, Menu, ChevronDown, ShieldCheck, Send, Bell, Trash2
} from 'lucide-react'
import { Area, AreaChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'

const EMPTY_MESSAGES = []

function Login({ onLogin, onResetPassword, startupError }) {
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [show, setShow] = useState(false)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)

  const submit = async (e) => {
    e.preventDefault()
    setError('')
    setLoading(true)
    try {
      await onLogin({ email, password })
    } catch (caught) {
      setPassword('')
      const code = caught?.code || ''
      const message = code === 'auth/invalid-credential' || code === 'auth/wrong-password'
          ? 'Email or password is incorrect.'
          : code === 'auth/user-disabled'
            ? 'This account is disabled. Contact an administrator.'
          : code === 'auth/configuration-not-found' || code === 'auth/operation-not-allowed'
            ? 'Email and password sign-in is not enabled for this Firebase project. Enable the Email/Password provider in Firebase Authentication.'
            : code === 'auth/unauthorized-domain'
              ? 'This website domain is not authorized for Firebase Authentication. Add it under Authentication settings in Firebase Console.'
              : code === 'auth/invalid-api-key'
                ? 'The Firebase API key is invalid. Check the VITE_FIREBASE_API_KEY setting.'
                : code === 'auth/network-request-failed'
                  ? 'Could not reach Firebase Authentication. Check your internet connection and try again.'
            : caught?.message || String(caught)
      setError(message)
    } finally {
      setLoading(false)
    }
  }
  const displayError = error || startupError
  return <main className="login-page">
    <section className="login-brand"><div className="brand-mark">T</div><div><strong>TRX FLOW</strong><span>Operations Platform</span></div></section>
    <section className="login-card">
      <div className="login-heading"><p>Welcome back</p><h1>Sign in to TRX FLOW</h1></div>
      <form onSubmit={submit}>
        <label>Email address<input type="email" value={email} onChange={e => setEmail(e.target.value)} required /></label>
        <label>Password<div className="password-wrap"><input type={show ? 'text' : 'password'} value={password} onChange={e => setPassword(e.target.value)} placeholder="Enter your password" required /><button type="button" onClick={() => setShow(!show)}>{show ? 'Hide' : 'Show'}</button></div></label>
        <div className="login-options"><span className="login-hint">Authorized staff only</span><button type="button" className="link-button" onClick={() => onResetPassword(email)}>Forgot password?</button></div>
        {displayError && <div className="login-error" role="alert">{displayError}</div>}
        <button className="primary login-submit" type="submit" disabled={loading}>{loading ? 'Signing in...' : 'Sign in'} <ArrowUpRight size={17}/></button>
      </form>
      <div className="login-security"><ShieldCheck size={15}/> Protected by enterprise authentication</div>
    </section>
  </main>
}

function Status({ value }) {
  const type = value.toLowerCase().replace(/\s+/g, '-')
  return <span className={`status ${type}`}><i />{value}</span>
}

function timestampMillis(value) {
  if (value?.toMillis) return value.toMillis()
  if (value?.toDate) return value.toDate().getTime()
  if (value instanceof Date) return value.getTime()
  return value ? new Date(value).getTime() : 0
}

function isOnline(presence) {
  const lastSeen = timestampMillis(presence?.lastSeenAt)
  return lastSeen > 0 && Date.now() - lastSeen < 150_000
}

export default function TrxFlow() {
  const [session, setSession] = useState(null)
  const [authLoading, setAuthLoading] = useState(firebaseEnabled)
  const [page, setPage] = useState('Dashboard')
  const [theme, setTheme] = useState(() => localStorage.getItem('trxflow-theme') || 'dark')
  const [sidebar, setSidebar] = useState(false)
  const [search, setSearch] = useState('')
  const [modal, setModal] = useState(false)
  const [accountToEdit, setAccountToEdit] = useState(null)
  const [amendmentRecord, setAmendmentRecord] = useState(null)
  const [correctionRecord, setCorrectionRecord] = useState(null)
  const [data, setData] = useState({
    accounts: [], paymentRecords: [], tasks: [], users: [], conversations: [],
    amendments: [], notifications: [], presence: [],
  })
  const [organizationSettings, setOrganizationSettings] = useState({})
  const [reportPreview, setReportPreview] = useState(null)
  const [lastSync, setLastSync] = useState(null)
  const [dataErrors, setDataErrors] = useState({})
  const [authStartupError, setAuthStartupError] = useState('')
  const [actionError, setActionError] = useState('')
  const [actionLoading, setActionLoading] = useState(false)
  const [reviewDialog, setReviewDialog] = useState(null)
  const [notificationsOpen, setNotificationsOpen] = useState(false)
  const [selectedConversationId, setSelectedConversationId] = useState('')

  useEffect(() => {
    document.documentElement.dataset.theme = theme
    localStorage.setItem('trxflow-theme', theme)
  }, [theme])

  useEffect(() => {
    if (!auth) return undefined
    return onAuthStateChanged(auth, async (user) => {
      if (!user) {
        setSession(null)
        setAuthLoading(false)
        return
      }

      try {
        const profileSnap = await getDoc(doc(db, 'users', user.uid))
        if (!profileSnap.exists()) {
          setAuthStartupError('No authorized profile is linked to this Firebase account. Ask an administrator to finish account setup.')
          await signOut(auth)
          setSession(null)
          setAuthLoading(false)
          return
        }
        const profile = profileSnap.data()
        if (profile.status !== 'active') {
          setAuthStartupError('This account is disabled. Contact an administrator.')
          await signOut(auth)
          setSession(null)
          setAuthLoading(false)
          return
        }
        if (!['admin', 'employee'].includes(profile.role)) {
          setAuthStartupError('This account profile has an invalid role. Contact an administrator.')
          await signOut(auth)
          setSession(null)
          setAuthLoading(false)
          return
        }
        setAuthStartupError('')
        setSession({
          role: profile.role,
          name: profile.name || user.email || 'User',
          uid: user.uid,
          email: user.email,
        })
      } catch (error) {
        setAuthStartupError(error.message || 'Could not load your account profile. Check Firestore access and try again.')
        setSession(null)
      } finally {
        setAuthLoading(false)
      }
    })
  }, [])

  useEffect(() => {
    if (!session?.uid || !firebaseEnabled) return undefined
    const sources = ['accounts', 'paymentRecords', 'tasks', 'users', 'conversations', 'amendments', 'notifications', 'presence']
    const unsubscribers = sources.map((name) => subscribeToCollection(
      name,
      session,
      (items) => {
        setData((current) => ({ ...current, [name]: items }))
        setDataErrors((current) => {
          const next = { ...current }
          delete next[name]
          return next
        })
        setLastSync(new Date())
      },
      (error) => setDataErrors((current) => ({ ...current, [name]: error.message })),
    ))
    const unsubscribeSettings = subscribeToOrganizationSettings(
      setOrganizationSettings,
      (error) => setDataErrors((current) => ({ ...current, settings: error.message })),
    )
    const updatePresence = () => markPresence(session.uid)
      .then(() => setDataErrors((current) => {
        const next = { ...current }
        delete next.presence
        return next
      }))
      .catch((error) => setDataErrors((current) => ({ ...current, presence: error.message })))
    updatePresence()
    const presenceTimer = window.setInterval(updatePresence, 60_000)
    return () => {
      window.clearInterval(presenceTimer)
      unsubscribers.forEach((unsubscribe) => unsubscribe())
      unsubscribeSettings()
    }
  }, [session])

  useEffect(() => {
    if (!session?.uid || !db) return undefined
    return onSnapshot(doc(db, 'users', session.uid), (snapshot) => {
      if (!snapshot.exists() || snapshot.data().status !== 'active') {
        setAuthStartupError('Your account has been blocked. Contact an administrator.')
        signOut(auth).catch((error) => setAuthStartupError(error.message))
      }
    }, (error) => setDataErrors((current) => ({ ...current, profile: error.message })))
  }, [session?.uid])
  const dataError = Object.entries(dataErrors).map(([source, message]) => `${source}: ${message}`).join(' · ')

  const handleLogin = async ({ email, password }) => {
    setAuthStartupError('')
    if (!firebaseEnabled) {
      throw new Error('Firebase is not configured. Add the project settings to .env and restart the app.')
    }

    const credential = await signInWithEmailAndPassword(auth, email, password)
    let profileSnap
    try {
      profileSnap = await getDoc(doc(db, 'users', credential.user.uid))
    } catch (error) {
      await signOut(auth)
      throw error
    }

    if (!profileSnap.exists()) {
      await signOut(auth)
      throw new Error('No authorized employee profile was found.')
    }

    const profile = profileSnap.data()
    if (profile.status !== 'active') {
      await signOut(auth)
      throw new Error('This account is disabled. Contact an administrator.')
    }

    if (!['admin', 'employee'].includes(profile.role)) {
      await signOut(auth)
      throw new Error('This user profile has an invalid role. Contact an administrator.')
    }

    const role = profile.role
    setAuthStartupError('')
    setSession({ role, name: profile.name || credential.user.email || 'User', uid: credential.user.uid })
  }

  const handleLogout = async () => {
    if (firebaseEnabled) await signOut(auth)
    setSession(null)
    setAuthStartupError('')
  }

  const handleResetPassword = async (email) => {
    if (!email) throw new Error('Enter your email address first.')
    if (!auth) throw new Error('Firebase is not configured.')
    await sendPasswordResetEmail(auth, email)
    window.alert('If an account exists for this address, a password reset email has been sent.')
  }

  if (authLoading) return <main className="login-page"><p>Checking your session…</p></main>
  if (!session) return <Login onLogin={handleLogin} onResetPassword={(email) => handleResetPassword(email).catch((error) => window.alert(error.message))} startupError={authStartupError} />

  const allNav = [
    ['Dashboard', LayoutDashboard], ['Accounts', Building2], ['Payment Records', ReceiptText], ['Amendments', ClipboardCheck],
    ['Employees', Users], ['Tasks', ClipboardCheck], ['Messages', MessageSquare],
    ['Reports', FileText], ['Settings', Settings], ['System Health', Activity]
  ]
  const adminOnly = new Set(['Employees', 'Reports', 'Settings', 'System Health'])
  const nav = allNav.filter(([label]) => session.role === 'admin' || !adminOnly.has(label))

  const filteredAccounts = data.accounts.filter(a =>
    (session.role === 'admin' || a.status !== 'Archived')
    && `${a.id} ${a.name} ${a.assignedToName || ''}`.toLowerCase().includes(search.toLowerCase()),
  )
  const searchedPayments = data.paymentRecords.filter((record) =>
    `${record.id} ${record.accountName} ${record.referenceNumber} ${record.createdByName} ${record.status}`.toLowerCase().includes(search.toLowerCase()))
  const filteredPayments = searchedPayments.filter((record) => !record.archivedAt)
  const activeAmendments = data.amendments.filter((amendment) => !amendment.archivedAt)
  const activeTasks = data.tasks.filter((task) => !task.archivedAt)
  const activeConversations = data.conversations.filter((conversation) => !conversation.archivedAt)
  const activeNotifications = data.notifications.filter((notification) => !notification.archivedAt)
  const searchResults = search.trim() ? [
    ...data.accounts.map((item) => ({ type: 'Account', title: item.name, target: 'Accounts', text: `${item.id} ${item.name}` })),
    ...filteredPayments.map((item) => ({ type: 'Payment', title: item.referenceNumber || item.id.slice(0, 8), target: 'Payment Records', text: `${item.referenceNumber} ${item.accountName} ${item.status}` })),
    ...activeAmendments.map((item) => ({ type: 'Amendment', title: item.referenceNumber || item.originalRecordId, target: 'Amendments', text: `${item.referenceNumber} ${item.originalRecordId} ${item.reason} ${item.status}` })),
    ...data.users.map((item) => ({ type: 'Employee', title: item.name || item.email, target: 'Employees', text: `${item.name} ${item.email}` })),
    ...activeTasks.map((item) => ({ type: 'Task', title: item.title, target: 'Tasks', text: `${item.title} ${item.description}` })),
    ...activeConversations.map((item) => ({ type: 'Message', title: item.lastMessage, target: 'Messages', text: item.lastMessage })),
  ].filter((item) => item.text?.toLowerCase().includes(search.trim().toLowerCase())).slice(0, 6) : []

  const openCreate = () => setModal(true)

  const runAction = async (action) => {
    setActionLoading(true)
    setActionError('')
    try {
      await action()
      return true
    } catch (error) {
      setActionError(error.message || 'The action failed. Check your connection and permissions.')
      return false
    } finally {
      setActionLoading(false)
    }
  }

  const handleResubmitCorrection = async (form) => {
    if (!correctionRecord) return
    const saved = await runAction(() => resubmitPaymentCorrection(correctionRecord, {
      accountId: form.accountId,
      accountName: data.accounts.find((account) => account.id === form.accountId)?.name || '',
      amount: form.amount,
      currency: form.currency,
      category: form.category,
      referenceNumber: form.referenceNumber,
      notes: form.notes,
    }, session))
    if (saved) setCorrectionRecord(null)
  }

  const handleCreateAmendment = async (form) => {
    if (!amendmentRecord) return
    const saved = await runAction(() => createAmendment(amendmentRecord, {
      amount: Number(form.amount),
      currency: form.currency,
      category: form.category,
      referenceNumber: form.referenceNumber,
      notes: form.notes,
    }, form.reason, session))
    if (saved) setAmendmentRecord(null)
  }

  const handleReviewAmendment = async (amendment, status) => {
    if (status === 'Rejected') {
      setReviewDialog({ type: 'amendment', item: amendment, status })
      return
    }
    await runAction(() => reviewAmendment(amendment, status, session))
  }

  const handleCreate = async (form) => {
    if (page === 'Accounts') {
      await createAccount({
        name: form.name,
        type: form.type,
        contactName: form.contactName,
        contactEmail: form.contactEmail,
        notes: form.notes,
        assignedEmployees: form.assignedTo ? [form.assignedTo] : [],
        assignedToName: data.users.find((user) => user.id === form.assignedTo)?.name || '',
      }, session)
    } else if (page === 'Payment Records') {
      await createPaymentRecord({
        accountId: form.accountId,
        accountName: data.accounts.find((account) => account.id === form.accountId)?.name || '',
        amount: form.amount,
        currency: form.currency,
        category: form.category,
        referenceNumber: form.referenceNumber,
        notes: form.notes,
        date: form.date,
      }, session)
    } else if (page === 'Tasks') {
      await createTask({
        title: form.name,
        description: form.notes,
        assignedTo: form.assignedTo,
        priority: form.priority,
        dueDate: form.dueDate,
        status: 'To Do',
      }, session)
    } else if (page === 'Messages') {
      const recipient = data.users.find((user) => user.id === form.recipientId)
      if (!recipient) throw new Error('Choose a valid recipient.')
      await createConversation(recipient, form.message.trim(), session)
    } else {
      throw new Error('This action is not available yet.')
    }
    setModal(false)
  }

  const handleReportExport = async (name) => {
    const records = await listReportData(name, session)
    downloadCsv(records, `${name}-${new Date().toISOString().slice(0, 10)}.csv`)
    await recordReportExport(name, records.length, session)
  }

  const handleReportPreview = async (name) => {
    const records = await listReportData(name, session)
    if (!records.length) throw new Error('There is no data to include in this report.')
    await recordReportExport(name, records.length, session)
    setReportPreview({ name, records, generatedAt: new Date() })
  }

  const handleWorkspaceReset = async () => {
    await runAction(() => resetWorkspaceData(session))
    try {
      return await getWorkspaceResetStatus()
    } catch (error) {
      setActionError(error.message || 'The reset finished, but its status could not be loaded.')
      return null
    }
  }

  const handleWorkspaceRestore = async () => {
    await runAction(() => restoreWorkspaceData(session))
    try {
      return await getWorkspaceResetStatus()
    } catch (error) {
      setActionError(error.message || 'The restore finished, but its status could not be loaded.')
      return null
    }
  }

  const handlePermanentChatDelete = async () => {
    let counts
    const succeeded = await runAction(async () => {
      counts = await permanentlyDeleteAllChats(session)
    })
    return succeeded ? counts : null
  }

  const handleReviewPayment = async (record, decision) => {
    if (decision === 'approve') {
      await runAction(() => reviewPayment(record, decision, session))
      return
    }
    setReviewDialog({ type: 'payment', item: record, decision })
  }

  const submitReviewNote = async (note) => {
    if (!reviewDialog) return
    const saved = await runAction(() => reviewDialog.type === 'payment'
      ? reviewPayment(reviewDialog.item, reviewDialog.decision, session, note)
      : reviewAmendment(reviewDialog.item, reviewDialog.status, session, note))
    if (saved) setReviewDialog(null)
  }

  const handleArchivePayment = async (record) => {
    const archived = !record.archivedAt
    const action = archived ? 'archive' : 'restore'
    if (!window.confirm(`${action === 'archive' ? 'Archive' : 'Restore'} payment record ${record.referenceNumber || record.id}? Archived records are retained for audit.`)) return
    await runAction(() => archivePaymentRecord(record, session, archived))
  }

  const handleArchiveAmendment = async (amendment) => {
    const archived = !amendment.archivedAt
    const action = archived ? 'archive' : 'restore'
    if (!window.confirm(`${action === 'archive' ? 'Archive' : 'Restore'} this amendment? The record will be retained for audit.`)) return
    await runAction(() => archiveAmendment(amendment, session, archived))
  }

  const handleUserStatus = async (user) => {
    const status = user.status === 'disabled' ? 'active' : 'disabled'
    const action = status === 'disabled' ? 'Block' : 'Unblock'
    if (!window.confirm(`${action} ${user.name || user.email || 'this user'}?${status === 'disabled' ? ' Their active session will be signed out and access to app data will be blocked.' : ''}`)) return
    await runAction(() => updateUserStatus(user, status, session))
  }

  const resetEmployeePassword = async (email) => {
    await sendPasswordResetEmail(auth, email)
    window.alert(`A password reset email has been sent to ${email}.`)
  }

  const handleUpdateAccount = async (form) => {
    if (!accountToEdit) return
    const saved = await runAction(() => updateAccount(accountToEdit, {
      name: form.name,
      type: form.type,
      status: form.status,
      notes: form.notes,
      assignedEmployees: form.assignedTo ? [form.assignedTo] : [],
      assignedToName: data.users.find((user) => user.id === form.assignedTo)?.name || '',
    }, session))
    if (saved) setAccountToEdit(null)
  }

  const archiveAccount = async (account) => {
    if (!window.confirm(`Archive ${account.name}? Employees will no longer see this account.`)) return
    await runAction(() => updateAccount(account, { status: 'Archived' }, session))
  }

  return <div className="app-shell">
    {sidebar && <button className="sidebar-backdrop" aria-label="Close navigation" onClick={() => setSidebar(false)} />}
    <aside className={`sidebar ${sidebar ? 'open' : ''}`}>
      <div className="brand"><div className="brand-mark">T</div><div><strong>{organizationSettings.name || 'TRX FLOW'}</strong><span>Operations</span></div></div>
      <nav>{nav.map(([label, Icon]) => <button key={label} className={page === label ? 'active' : ''} onClick={() => { setPage(label); setSidebar(false) }}><Icon size={18}/><span>{label}</span>{label === 'Messages' && activeNotifications.filter((notification) => !notification.read && notification.metadata?.conversationId).length > 0 && <b>{activeNotifications.filter((notification) => !notification.read && notification.metadata?.conversationId).length}</b>}</button>)}</nav>
      <div className="sidebar-user"><div className="avatar">OM</div><div><strong>{session.name}</strong><span>{session.role === 'admin' ? 'Administrator' : 'Employee'}</span></div><ChevronDown size={15}/></div>
    </aside>

    <div className="workspace">
      <header className="topbar">
        <button className="icon-button menu-button" onClick={() => setSidebar(true)}><Menu size={20}/></button>
        <div className="global-search"><Search size={17}/><input value={search} onChange={e => setSearch(e.target.value)} placeholder="Search accounts, records, employees..." aria-label="Search authorized records"/><kbd>⌘ K</kbd>{searchResults.length > 0 && <div className="global-search-results">{searchResults.map((item, index) => <button key={`${item.type}-${index}`} onClick={() => { setPage(item.target); setSearch('') }}><span>{item.type}</span><strong>{item.title || 'Untitled'}</strong></button>)}</div>}</div>
        <div className="top-actions"><button className="icon-button" onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')} aria-label="Toggle theme">{theme === 'dark' ? <Sun size={18}/> : <Moon size={18}/>}</button><button className="icon-button notification-button" aria-label={`Notifications${activeNotifications.filter((notification) => !notification.read).length ? `, ${activeNotifications.filter((notification) => !notification.read).length} unread` : ''}`} aria-expanded={notificationsOpen} onClick={() => setNotificationsOpen(!notificationsOpen)}><Bell size={18}/>{activeNotifications.some((notification) => !notification.read) && <i/>}</button><button className="top-avatar" aria-label="Sign out" onClick={handleLogout}>{session.name.split(' ').map((part) => part[0]).join('').slice(0, 2)}</button></div>
      </header>

      <main className="content">
        {dataError && <div className="app-error" role="alert">{dataError}</div>}
        {actionError && <div className="app-error" role="alert">{actionError}<button onClick={() => setActionError('')} aria-label="Dismiss error"><X size={14}/></button></div>}
        <div className="page-heading"><div><div className="breadcrumbs">Workspace <span>/</span> {page}</div><h1>{page}</h1></div>{(page === 'Payment Records' || (session.role === 'admin' && ['Accounts','Tasks'].includes(page))) && <button className="primary" onClick={openCreate}><Plus size={17}/>{page === 'Payment Records' ? 'Add record' : page === 'Accounts' ? 'Create account' : 'Create task'}</button>}</div>

        {page === 'Dashboard' && <Dashboard setPage={setPage} data={data} />}
        {page === 'Accounts' && <Accounts data={filteredAccounts} role={session.role} onEdit={setAccountToEdit} onArchive={archiveAccount} />}
        {page === 'Payment Records' && <Payments data={searchedPayments} users={data.users} role={session.role} currentUid={session.uid} onReview={handleReviewPayment} onAmend={setAmendmentRecord} onCorrect={setCorrectionRecord} onArchive={handleArchivePayment} loading={actionLoading} />}
        {page === 'Amendments' && <Amendments data={data.amendments} users={data.users} role={session.role} onReview={handleReviewAmendment} onArchive={handleArchiveAmendment} loading={actionLoading} />}
        {page === 'Employees' && <Employees data={data.users.filter((person) => `${person.name} ${person.email}`.toLowerCase().includes(search.toLowerCase()))} presence={data.presence} onReset={(email) => runAction(() => resetEmployeePassword(email))} onStatus={handleUserStatus} loading={actionLoading} />}
        {page === 'Tasks' && <Tasks data={activeTasks.filter((task) => `${task.title} ${task.description}`.toLowerCase().includes(search.toLowerCase()))} employees={data.users} role={session.role} onStatus={(task, status) => runAction(() => updateTaskStatus(task, status, session))} />}
        {page === 'Messages' && <Messages conversations={activeConversations} users={data.users} presence={data.presence} session={session} selectedId={selectedConversationId} onSelectConversation={setSelectedConversationId} onStart={(form) => runAction(() => handleCreate(form))} onDelete={(conversationId, message) => runAction(() => deleteConversationMessage(conversationId, message, session))} />}
        {page === 'Reports' && <Reports preview={reportPreview} onClosePreview={() => setReportPreview(null)} onPrint={(name) => runAction(() => handleReportPreview(name))} onExport={(name) => runAction(() => handleReportExport(name))} />}
        {page === 'Settings' && <SettingsPage
          key={`${organizationSettings.name || ''}-${organizationSettings.currency || ''}`}
          settings={organizationSettings}
          loading={actionLoading}
          onSave={(settings) => runAction(() => saveOrganizationSettings(settings, session))}
          onReset={handleWorkspaceReset}
          onRestore={handleWorkspaceRestore}
          onDeleteChats={handlePermanentChatDelete}
        />}
        {page === 'System Health' && <Health firebaseEnabled={firebaseEnabled} dataError={dataError} lastSync={lastSync} />}
      </main>
    </div>

    {modal && <CreateModal page={page} accounts={data.accounts} employees={data.users} defaultCurrency={organizationSettings.currency || 'USD'} onClose={() => setModal(false)} onSubmit={(form) => runAction(() => handleCreate(form))} loading={actionLoading} />}
    {amendmentRecord && <AmendmentModal record={amendmentRecord} onClose={() => setAmendmentRecord(null)} onSubmit={handleCreateAmendment} loading={actionLoading} />}
    {correctionRecord && <CorrectionModal record={correctionRecord} accounts={data.accounts} onClose={() => setCorrectionRecord(null)} onSubmit={handleResubmitCorrection} loading={actionLoading} />}
    {accountToEdit && <EditAccountModal account={accountToEdit} employees={data.users} onClose={() => setAccountToEdit(null)} onSubmit={handleUpdateAccount} loading={actionLoading} />}
    {reviewDialog && <ReviewNoteModal
      title={reviewDialog.type === 'payment'
        ? reviewDialog.decision === 'correction' ? 'Request a correction' : 'Reject payment record'
        : 'Reject amendment'}
      prompt={reviewDialog.type === 'payment'
        ? reviewDialog.decision === 'correction' ? 'Explain what needs to be corrected.' : 'Provide a reason for rejection.'
        : 'Provide a reason for rejecting this amendment.'}
      loading={actionLoading}
      onClose={() => setReviewDialog(null)}
      onSubmit={submitReviewNote}
    />}
    {notificationsOpen && <NotificationCenter
      notifications={activeNotifications}
      loading={actionLoading}
      onClose={() => setNotificationsOpen(false)}
      onOpen={(notification) => {
        const target = notification.metadata?.conversationId ? 'Messages'
          : notification.metadata?.recordId ? 'Payment Records'
            : notification.metadata?.amendmentId ? 'Amendments'
              : notification.metadata?.taskId ? 'Tasks'
                : notification.metadata?.accountId ? 'Accounts'
                  : null
        if (notification.metadata?.conversationId) setSelectedConversationId(notification.metadata.conversationId)
        if (target) setPage(target)
        if (!notification.read) runAction(() => markNotificationRead(notification))
        setNotificationsOpen(false)
      }}
      onMarkRead={(notification) => runAction(() => markNotificationRead(notification))}
    />}
  </div>
}

function Dashboard({ setPage, data }) {
  const paymentRecords = data.paymentRecords
    .filter((record) => !record.archivedAt)
    .sort((a, b) => timestampMillis(b.createdAt) - timestampMillis(a.createdAt))
  const pending = paymentRecords.filter((record) => record.status === 'Pending Review').length
  const approved = paymentRecords.filter((record) => record.status === 'Approved')
  const approvedTotal = approved.reduce((sum, record) => sum + Number(record.amount || 0), 0)
  const stats = [
    ['Accounts', data.accounts.length], ['Employees', data.users.filter((user) => user.role === 'employee').length],
    ['Pending records', pending], ['Approved value', new Intl.NumberFormat(undefined, { style: 'currency', currency: 'USD', maximumFractionDigits: 0 }).format(approvedTotal)],
  ]
  const records = paymentRecords.slice(0, 3)
  const statuses = ['Approved', 'Pending Review', 'Rejected'].map((status) => ({
    status,
    count: paymentRecords.filter((record) => record.status === status).length,
  }))
  const total = paymentRecords.length || 1
  return <><div className="stats-grid">{stats.map(([title, value]) => <article className="stat-card" key={title}><div className="stat-top"><span>{title}</span><MoreHorizontal size={17}/></div><strong>{value}</strong><div className="change"><span>Live Firestore data</span></div></article>)}</div>
    <div className="dashboard-grid"><section className="panel chart-panel"><div className="panel-heading"><div><h3>Payment activity</h3><p>Latest recorded payment amounts</p></div></div><div className="chart-summary"><strong>{records.length} recent records</strong></div><div className="chart"><ResponsiveContainer width="100%" height="100%"><AreaChart data={paymentRecords.slice(0, 8).map((record, index) => ({ name: record.referenceNumber || `Record ${index + 1}`, amount: Number(record.amount || 0) }))}><defs><linearGradient id="blue" x1="0" y1="0" x2="0" y2="1"><stop offset="5%" stopColor="#4f7cff" stopOpacity={0.28}/><stop offset="95%" stopColor="#4f7cff" stopOpacity={0}/></linearGradient></defs><XAxis dataKey="name" axisLine={false} tickLine={false}/><YAxis axisLine={false} tickLine={false}/><Tooltip/><Area type="monotone" dataKey="amount" stroke="#4f7cff" strokeWidth={2.5} fill="url(#blue)"/></AreaChart></ResponsiveContainer></div></section>
    <section className="panel"><div className="panel-heading"><div><h3>Record status</h3><p>Current approval pipeline</p></div></div><div className="status-chart"><div className="donut"><div><strong>{pending}</strong><span>Pending</span></div></div><div className="legend">{statuses.map(({ status, count }) => <p key={status}><i className={status === 'Approved' ? 'approved' : status === 'Rejected' ? 'rejected' : 'pending'}/><span>{status}</span><strong>{Math.round(count / total * 100)}%</strong></p>)}</div></div></section></div>
    <section className="panel table-panel"><div className="panel-heading"><div><h3>Recent payment records</h3><p>Latest submissions</p></div><button className="link-button" onClick={() => setPage('Payment Records')}>View all <ArrowUpRight size={14}/></button></div><PaymentTable rows={records} users={data.users} /></section>
  </>
}

function Pagination({ page, pageSize, total, onChange }) {
  const pageCount = Math.ceil(total / pageSize)
  useEffect(() => {
    if (pageCount > 0 && page > pageCount) onChange(pageCount)
  }, [page, pageCount, onChange])
  if (pageCount <= 1) return null
  const first = (page - 1) * pageSize + 1
  const last = Math.min(page * pageSize, total)
  return <div className="pagination"><span>Showing {first}–{last} of {total}</span><div><button disabled={page === 1} onClick={() => onChange(page - 1)}>Previous</button><span>Page {page} of {pageCount}</span><button disabled={page === pageCount} onClick={() => onChange(page + 1)}>Next</button></div></div>
}

function Accounts({ data, role, onEdit, onArchive }) {
  const [status, setStatus] = useState('all')
  const [type, setType] = useState('all')
  const [page, setPage] = useState(1)
  const pageSize = 10
  const filtered = data.filter((account) => (status === 'all' || (account.status || 'Active') === status) && (type === 'all' || account.type === type))
  const visible = filtered.slice((page - 1) * pageSize, page * pageSize)
  return <section className="panel table-panel"><div className="table-toolbar"><div><h3>All accounts</h3><p>{filtered.length} accounts found</p></div><div className="toolbar-actions"><select aria-label="Filter accounts by status" value={status} onChange={(event) => { setStatus(event.target.value); setPage(1) }}><option value="all">All statuses</option>{['Active', 'Inactive', 'Review', 'Archived'].map((value) => <option key={value}>{value}</option>)}</select><select aria-label="Filter accounts by type" value={type} onChange={(event) => { setType(event.target.value); setPage(1) }}><option value="all">All types</option>{['Business', 'Enterprise', 'Individual'].map((value) => <option key={value}>{value}</option>)}</select></div></div><div className="table-wrap"><table><thead><tr><th>Account</th><th>Assigned to</th><th>Type</th><th>Status</th><th>Created</th>{role === 'admin' && <th>Actions</th>}</tr></thead><tbody>{visible.map((a) => <tr key={a.id}><td><div className="account-name"><div className="account-icon"><Building2 size={16}/></div><div><strong>{a.name}</strong><span>{a.id}</span></div></div></td><td>{a.assignedToName || (a.assignedEmployees || []).join(', ') || 'Unassigned'}</td><td>{a.type || '—'}</td><td><Status value={a.status || 'Active'}/></td><td>{dateLabel(a.createdAt)}</td>{role === 'admin' && <td><div className="inline-actions"><button onClick={() => onEdit(a)}>Edit</button>{a.status !== 'Archived' && <button className="reject-button" onClick={() => onArchive(a)}>Archive</button>}</div></td>}</tr>)}</tbody></table>{filtered.length === 0 && <p className="empty-state">No accounts available for this account.</p>}</div><Pagination page={page} pageSize={pageSize} total={filtered.length} onChange={setPage}/></section>
}

function PaymentTable({ rows, users = [], role, currentUid, onReview, onAmend, onCorrect, onArchive, loading }) {
  return <div className="table-wrap"><table><thead><tr><th>Record</th><th>Account</th><th>Employee</th><th>Amount</th><th>Date</th><th>Status</th>{(role === 'admin' || role === 'employee') && <th>Action</th>}</tr></thead><tbody>{rows.map((record) => <tr key={record.id} className={record.archivedAt ? 'archived-row' : ''}><td><strong>{record.referenceNumber || record.id.slice(0, 8)}</strong></td><td>{record.accountName || record.accountId || '—'}</td><td>{users.find((user) => user.id === record.createdBy)?.name || record.createdBy}</td><td className="amount">{new Intl.NumberFormat(undefined, { style: 'currency', currency: record.currency || 'USD' }).format(Number(record.amount || 0))}</td><td>{dateLabel(record.date || record.createdAt)}</td><td><Status value={record.archivedAt ? 'Archived' : record.status || 'Draft'}/>{record.reviewNote && <small className="review-note">{record.reviewNote}</small>}</td>{role === 'admin' && <td><div className="inline-actions">{!record.archivedAt && record.status === 'Pending Review' && <>{record.createdBy !== currentUid && <button className="approve-button" disabled={loading} onClick={() => onReview(record, 'approve')}>Approve</button>}<button className="reject-button" disabled={loading} onClick={() => onReview(record, 'reject')}>Reject</button><button className="request-button" disabled={loading} onClick={() => onReview(record, 'correction')}>Request correction</button></> }<button className={record.archivedAt ? 'restore-button' : 'archive-button'} disabled={loading} onClick={() => onArchive(record)}>{record.archivedAt ? 'Restore' : 'Archive'}</button></div></td>}{role === 'employee' && <td>{record.status === 'Approved' ? <button className="filter-button" onClick={() => onAmend(record)}>Request amendment</button> : record.status === 'Correction Requested' ? <button className="filter-button" onClick={() => onCorrect(record)}>Submit correction</button> : '—'}</td>}</tr>)}</tbody></table>{rows.length === 0 && <p className="empty-state">No payment records yet.</p>}</div>
}

function Payments({ data, users, role, currentUid, onReview, onAmend, onCorrect, onArchive, loading }) {
  const [status, setStatus] = useState('all')
  const [showArchived, setShowArchived] = useState(false)
  const [page, setPage] = useState(1)
  const pageSize = 10
  const filtered = data
    .filter((record) => (showArchived || !record.archivedAt)
      && (status === 'all' || record.status === status))
    .sort((a, b) => timestampMillis(b.createdAt) - timestampMillis(a.createdAt))
  const visible = filtered.slice((page - 1) * pageSize, page * pageSize)
  return <section className="panel table-panel"><div className="table-toolbar"><div><h3>Payment records</h3><p>{filtered.length} records · filter and review submissions</p></div><div className="toolbar-actions">{role === 'admin' && <label className="archive-toggle"><input type="checkbox" checked={showArchived} onChange={(event) => { setShowArchived(event.target.checked); setPage(1) }}/>Show archived</label>}<select aria-label="Filter payments by status" value={status} onChange={(event) => { setStatus(event.target.value); setPage(1) }}><option value="all">All statuses</option>{['Draft', 'Pending Review', 'Approved', 'Correction Requested', 'Rejected', 'Cancelled'].map((value) => <option key={value}>{value}</option>)}</select></div></div><PaymentTable rows={visible} users={users} role={role} currentUid={currentUid} onReview={onReview} onAmend={onAmend} onCorrect={onCorrect} onArchive={onArchive} loading={loading}/><Pagination page={page} pageSize={pageSize} total={filtered.length} onChange={setPage}/></section>
}
function Amendments({ data, users, role, onReview, onArchive, loading }) {
  const [showArchived, setShowArchived] = useState(false)
  const visible = data.filter((amendment) => showArchived || !amendment.archivedAt)
  return <section className="panel table-panel"><div className="table-toolbar"><div><h3>Payment amendments</h3><p>Approved original records remain unchanged; amendment decisions are stored separately.</p></div>{role === 'admin' && <label className="archive-toggle"><input type="checkbox" checked={showArchived} onChange={(event) => setShowArchived(event.target.checked)}/>Show archived</label>}</div><div className="table-wrap"><table><thead><tr><th>Original record</th><th>Requested by</th><th>Reason</th><th>Proposed changes</th><th>Status</th>{role === 'admin' && <th>Actions</th>}</tr></thead><tbody>{visible.map((amendment) => <tr key={amendment.id} className={amendment.archivedAt ? 'archived-row' : ''}><td>{amendment.referenceNumber || amendment.originalRecordId}</td><td>{users.find((user) => user.id === amendment.createdBy)?.name || amendment.createdBy}</td><td>{amendment.reason}</td><td>{Object.entries(amendment.proposedChanges || {}).map(([key, value]) => `${key}: ${value}`).join(', ')}</td><td><Status value={amendment.archivedAt ? 'Archived' : amendment.status}/>{amendment.reviewNote && <small className="review-note">{amendment.reviewNote}</small>}</td>{role === 'admin' && <td><div className="inline-actions">{!amendment.archivedAt && amendment.status === 'Pending Review' && <><button className="approve-button" disabled={loading} onClick={() => onReview(amendment, 'Approved')}>Approve</button><button className="reject-button" disabled={loading} onClick={() => onReview(amendment, 'Rejected')}>Reject</button></>}<button className={amendment.archivedAt ? 'restore-button' : 'archive-button'} disabled={loading} onClick={() => onArchive(amendment)}>{amendment.archivedAt ? 'Restore' : 'Archive'}</button></div></td>}</tr>)}</tbody></table>{visible.length === 0 && <p className="empty-state">No amendment requests found.</p>}</div></section>
}

function Employees({ data, presence, onReset, onStatus, loading }) {
  const employees = data.filter((person) => person.role === 'employee')
  const presenceByUid = new Map(presence.map((entry) => [entry.id, entry]))
  return <><section className="panel"><h3>Managing staff access</h3><p>Blocking a user sets their profile status to disabled, signs out their active app session, and prevents access under the Firestore rules. It does not delete the Firebase Authentication account.</p></section><section className="panel table-panel"><div className="table-toolbar"><div><h3>Team members</h3><p>{employees.length} employees</p></div></div><div className="table-wrap"><table><thead><tr><th>Employee</th><th>Employee ID</th><th>Presence</th><th>Status</th><th>Access</th></tr></thead><tbody>{employees.map((employee) => <tr key={employee.id}><td><div className="employee"><div className="employee-avatar">{(employee.name || employee.email || 'U').split(' ').map((part) => part[0]).join('')}</div><div><strong>{employee.name || 'Employee'}</strong><span>{employee.email}</span></div></div></td><td>{employee.id.slice(0, 8)}</td><td><Status value={isOnline(presenceByUid.get(employee.id)) ? 'Online' : 'Offline'}/></td><td><Status value={employee.status === 'disabled' ? 'Inactive' : 'Active'}/></td>  <td><div className="inline-actions"><button className={employee.status === 'disabled' ? 'restore-button' : 'reject-button'} disabled={loading} onClick={() => onStatus(employee)}>{employee.status === 'disabled' ? 'Unblock' : 'Block'}</button><button disabled={loading || !employee.email} onClick={() => onReset(employee.email)}>Send password reset</button></div></td></tr>)}</tbody></table>{employees.length === 0 && <p className="empty-state">No employees found.</p>}</div></section></>
}

function Tasks({ data, employees, role, onStatus }) {
  const [status, setStatus] = useState('all')
  const [priority, setPriority] = useState('all')
  const [page, setPage] = useState(1)
  const pageSize = 9
  const filtered = data.filter((task) => (status === 'all' || (task.status || 'To Do') === status) && (priority === 'all' || (task.priority || 'Normal') === priority))
  const visible = filtered.slice((page - 1) * pageSize, page * pageSize)
  return <><div className="task-filters"><span>{filtered.length} tasks</span><select aria-label="Filter tasks by status" value={status} onChange={(event) => { setStatus(event.target.value); setPage(1) }}><option value="all">All statuses</option>{['To Do', 'In Progress', 'Waiting', 'Completed'].map((value) => <option key={value}>{value}</option>)}</select><select aria-label="Filter tasks by priority" value={priority} onChange={(event) => { setPriority(event.target.value); setPage(1) }}><option value="all">All priorities</option>{['Low', 'Normal', 'High', 'Urgent'].map((value) => <option key={value}>{value}</option>)}</select></div><section className="task-grid">{visible.map((task)=><article className="task-card" key={task.id}><div><Status value={task.status || 'To Do'}/></div><h3>{task.title}</h3><p>{employees.find((person) => person.id === task.assignedTo)?.name || task.assignedTo || 'Unassigned'} · {task.priority || 'Normal'} priority</p><footer><span><Clock3 size={14}/>{dateLabel(task.dueDate)}</span>{role === 'employee' && task.status !== 'Completed' && <select aria-label={`Update status for ${task.title}`} value={task.status || 'To Do'} onChange={(event) => onStatus(task, event.target.value)}><option>To Do</option><option>In Progress</option><option>Waiting</option><option>Completed</option></select>}</footer></article>)}</section>{filtered.length === 0 && <p className="empty-state">No tasks match the selected filters.</p>}<Pagination page={page} pageSize={pageSize} total={filtered.length} onChange={setPage}/></>
}

function CreateModal({ page, accounts, employees, defaultCurrency, onClose, onSubmit, loading }) {
  const [values, setValues] = useState({ currency: defaultCurrency, type: 'Business', priority: 'Normal' })
  const set = (key) => (event) => setValues((current) => ({ ...current, [key]: event.target.value }))
  const isAccount = page === 'Accounts'
  const isPayment = page === 'Payment Records'
  const title = isAccount ? 'Create account' : isPayment ? 'Add payment record' : 'Create task'
  const submit = (event) => {
    event.preventDefault()
    onSubmit(values)
  }
  const textField = (key, label, props = {}) => <label>{label}<input required={props.required !== false} type={props.type || 'text'} value={values[key] || ''} onChange={set(key)} {...props}/></label>
  const selectField = (key, label, options) => <label>{label}<select required value={values[key] || ''} onChange={set(key)}><option value="">Select…</option>{options.map(([value, name]) => <option key={value} value={value}>{name}</option>)}</select></label>

  return <div className="modal-backdrop" onMouseDown={onClose}><section className="modal" onMouseDown={(event) => event.stopPropagation()}><form onSubmit={submit}>
    <div className="modal-heading"><div><span>New entry</span><h2>{title}</h2></div><button type="button" className="icon-button" onClick={onClose} aria-label="Close dialog"><X size={18}/></button></div>
    <div className="form-grid">
      {isAccount && <>{textField('name', 'Account name')}{selectField('type', 'Account type', [['Business','Business'],['Enterprise','Enterprise'],['Individual','Individual']])}{selectField('assignedTo', 'Assign employee', employees.filter((person) => person.role === 'employee' && person.status !== 'disabled').map((person) => [person.id, person.name || person.email]))}{textField('contactName', 'Contact name', { required: false })}{textField('contactEmail', 'Contact email', { type: 'email', required: false })}<label className="full">Internal notes<textarea value={values.notes || ''} onChange={set('notes')}/></label></>}
      {isPayment && <>{selectField('accountId', 'Account', accounts.map((account) => [account.id, account.name]))}{textField('amount', 'Amount', { type: 'number', min: '0.01', step: '0.01' })}{selectField('currency', 'Currency', [['USD','USD'],['EUR','EUR'],['GBP','GBP']])}{textField('category', 'Category')}{textField('referenceNumber', 'Reference number')}{textField('date', 'Record date', { type: 'date' })}<label className="full">Notes<textarea value={values.notes || ''} onChange={set('notes')}/></label></>}
      {!isAccount && !isPayment && <>{textField('name', 'Task title')}{selectField('assignedTo', 'Assign to', employees.filter((person) => person.role === 'employee' && person.status !== 'disabled').map((person) => [person.id, person.name || person.email]))}{selectField('priority', 'Priority', [['Low','Low'],['Normal','Normal'],['High','High'],['Urgent','Urgent']])}{textField('dueDate', 'Due date', { type: 'date' })}<label className="full">Description<textarea value={values.notes || ''} onChange={set('notes')}/></label></>}
    </div>
    <div className="modal-actions"><button type="button" className="secondary" onClick={onClose}>Cancel</button><button className="primary" type="submit" disabled={loading}>{loading ? 'Saving…' : 'Create'}</button></div>
  </form></section></div>
}

function AmendmentModal({ record, onClose, onSubmit, loading }) {
  const [values, setValues] = useState({
    amount: String(record.amount ?? ''),
    currency: record.currency || 'USD',
    category: record.category || '',
    referenceNumber: record.referenceNumber || '',
    notes: record.notes || '',
    reason: '',
  })
  const set = (key) => (event) => setValues((current) => ({ ...current, [key]: event.target.value }))
  return <div className="modal-backdrop" onMouseDown={onClose}><section className="modal" onMouseDown={(event) => event.stopPropagation()}><form onSubmit={(event) => { event.preventDefault(); onSubmit(values) }}>
    <div className="modal-heading"><div><span>Controlled change request</span><h2>Request payment amendment</h2></div><button type="button" className="icon-button" onClick={onClose} aria-label="Close dialog"><X size={18}/></button></div>
    <div className="form-grid"><label>Amount<input type="number" min="0.01" step="0.01" required value={values.amount} onChange={set('amount')}/></label><label>Currency<select value={values.currency} onChange={set('currency')}><option>USD</option><option>EUR</option><option>GBP</option></select></label><label>Category<input required value={values.category} onChange={set('category')}/></label><label>Reference number<input required value={values.referenceNumber} onChange={set('referenceNumber')}/></label><label className="full">Proposed notes<textarea value={values.notes} onChange={set('notes')}/></label><label className="full">Reason for correction<textarea required value={values.reason} onChange={set('reason')}/></label></div>
    <div className="modal-actions"><button type="button" className="secondary" onClick={onClose}>Cancel</button><button className="primary" disabled={loading}>{loading ? 'Submitting…' : 'Submit request'}</button></div>
  </form></section></div>
}

function CorrectionModal({ record, accounts, onClose, onSubmit, loading }) {
  const [values, setValues] = useState({
    accountId: record.accountId || '',
    amount: String(record.amount ?? ''),
    currency: record.currency || 'USD',
    category: record.category || '',
    referenceNumber: record.referenceNumber || '',
    notes: record.notes || '',
  })
  const set = (key) => (event) => setValues((current) => ({ ...current, [key]: event.target.value }))
  return <div className="modal-backdrop" onMouseDown={onClose}><section className="modal" onMouseDown={(event) => event.stopPropagation()}><form onSubmit={(event) => { event.preventDefault(); onSubmit(values) }}>
    <div className="modal-heading"><div><span>Update requested fields</span><h2>Resubmit payment record</h2><p>{record.reviewNote}</p></div><button type="button" className="icon-button" onClick={onClose} aria-label="Close dialog"><X size={18}/></button></div>
    <div className="form-grid"><label>Account<select required value={values.accountId} onChange={set('accountId')}>{accounts.map((account) => <option value={account.id} key={account.id}>{account.name}</option>)}</select></label><label>Amount<input type="number" min="0.01" step="0.01" required value={values.amount} onChange={set('amount')}/></label><label>Currency<select value={values.currency} onChange={set('currency')}><option>USD</option><option>EUR</option><option>GBP</option></select></label><label>Category<input required value={values.category} onChange={set('category')}/></label><label>Reference number<input required value={values.referenceNumber} onChange={set('referenceNumber')}/></label><label className="full">Notes<textarea value={values.notes} onChange={set('notes')}/></label></div>
    <div className="modal-actions"><button type="button" className="secondary" onClick={onClose}>Cancel</button><button className="primary" disabled={loading}>{loading ? 'Submitting…' : 'Resubmit for review'}</button></div>
  </form></section></div>
}

function EditAccountModal({ account, employees, onClose, onSubmit, loading }) {
  const [values, setValues] = useState({
    name: account.name || '',
    type: account.type || 'Business',
    status: account.status || 'Active',
    assignedTo: account.assignedEmployees?.[0] || '',
    notes: account.notes || '',
  })
  const set = (key) => (event) => setValues((current) => ({ ...current, [key]: event.target.value }))
  return <div className="modal-backdrop" onMouseDown={onClose}><section className="modal" onMouseDown={(event) => event.stopPropagation()}><form onSubmit={(event) => { event.preventDefault(); onSubmit(values) }}>
    <div className="modal-heading"><div><span>{account.id}</span><h2>Edit account</h2></div><button type="button" className="icon-button" onClick={onClose} aria-label="Close dialog"><X size={18}/></button></div>
    <div className="form-grid"><label>Account name<input required value={values.name} onChange={set('name')}/></label><label>Type<select value={values.type} onChange={set('type')}><option>Business</option><option>Enterprise</option><option>Individual</option></select></label><label>Status<select value={values.status} onChange={set('status')}><option>Active</option><option>Inactive</option><option>Review</option><option>Archived</option></select></label><label>Assigned employee<select value={values.assignedTo} onChange={set('assignedTo')}><option value="">Unassigned</option>{employees.filter((person) => person.role === 'employee' && person.status !== 'disabled').map((person) => <option key={person.id} value={person.id}>{person.name || person.email}</option>)}</select></label><label className="full">Internal notes<textarea value={values.notes} onChange={set('notes')}/></label></div>
    <div className="modal-actions"><button type="button" className="secondary" onClick={onClose}>Cancel</button><button className="primary" disabled={loading}>{loading ? 'Saving…' : 'Save account'}</button></div>
  </form></section></div>
}

function Messages({ conversations, users, presence, session, selectedId, onSelectConversation, onStart, onDelete }) {
  const [messagesByConversation, setMessagesByConversation] = useState({})
  const chatBodyRef = useRef(null)
  const [draft, setDraft] = useState('')
  const [sending, setSending] = useState(false)
  const [error, setError] = useState('')
  const groupedConversations = useMemo(() => {
    const groups = new Map()
    conversations.forEach((conversation) => {
      if (conversation.archivedAt) return
      const otherUid = conversation.participants?.find((uid) => uid !== session.uid)
      if (!otherUid) return
      const group = groups.get(otherUid) || {
        id: otherUid,
        otherUid,
        name: conversation.participantNames?.[otherUid] || 'Conversation',
        conversations: [],
      }
      group.conversations.push(conversation)
      groups.set(otherUid, group)
    })

    return [...groups.values()].map((group) => {
      const latestFirst = [...group.conversations].sort(
        (a, b) => timestampMillis(b.updatedAt || b.createdAt) - timestampMillis(a.updatedAt || a.createdAt),
      )
      return {
        ...group,
        conversations: latestFirst,
        latestConversation: latestFirst[0],
        name: latestFirst[0]?.participantNames?.[group.otherUid] || group.name,
      }
    })
  }, [conversations, session.uid])
  const presenceByUid = useMemo(() => new Map(presence.map((entry) => [entry.id, entry])), [presence])
  const orderedConversations = useMemo(() => [...groupedConversations].sort((a, b) => {
    const aSelected = a.id === selectedId || a.conversations.some((conversation) => conversation.id === selectedId)
    const bSelected = b.id === selectedId || b.conversations.some((conversation) => conversation.id === selectedId)
    if (aSelected !== bSelected) return aSelected ? -1 : 1
    const aOnline = isOnline(presenceByUid.get(a.otherUid))
    const bOnline = isOnline(presenceByUid.get(b.otherUid))
    if (aOnline !== bOnline) return aOnline ? -1 : 1
    return timestampMillis(b.latestConversation.updatedAt || b.latestConversation.createdAt)
      - timestampMillis(a.latestConversation.updatedAt || a.latestConversation.createdAt)
  }), [groupedConversations, presenceByUid, selectedId])
  const selected = orderedConversations.find((group) => group.id === selectedId
    || group.conversations.some((conversation) => conversation.id === selectedId)) || orderedConversations[0]
  const selectedThreadIds = selected?.conversations.map((conversation) => conversation.id).sort().join(',') || ''
  const messages = useMemo(() => {
    if (!selectedThreadIds) return EMPTY_MESSAGES
    return selectedThreadIds.split(',').flatMap((conversationId) =>
      (messagesByConversation[conversationId] || []).map((message) => ({ ...message, conversationId })),
    ).sort((a, b) => timestampMillis(a.createdAt) - timestampMillis(b.createdAt))
  }, [messagesByConversation, selectedThreadIds])
  useEffect(() => {
    if (!selectedThreadIds) return undefined
    const unsubscribers = selectedThreadIds.split(',').map((conversationId) => subscribeToMessages(
      conversationId,
      (items) => setMessagesByConversation((current) => ({ ...current, [conversationId]: items })),
      (reason) => setError(reason.message),
    ))
    return () => unsubscribers.forEach((unsubscribe) => unsubscribe())
  }, [selectedThreadIds])
  useEffect(() => {
    if (chatBodyRef.current) chatBodyRef.current.scrollTop = chatBodyRef.current.scrollHeight
  }, [messages, selected?.id])
  const send = async (event) => {
    event.preventDefault()
    if (!draft.trim() || !selected?.id) return
    setSending(true)
    try {
      await sendConversationMessage(selected.latestConversation.id, draft.trim(), session)
      setDraft('')
      setError('')
    } catch (reason) {
      setError(reason?.message || 'Unable to send message. Please try again.')
    } finally {
      setSending(false)
    }
  }
  const otherName = selected?.name || 'Select a conversation'
  const online = isOnline(presenceByUid.get(selected?.otherUid))
  const removeMessage = async (message) => {
    if (!window.confirm('Delete this message? It will be replaced by a deletion notice.')) return
    try {
      await onDelete(message.conversationId, message)
      setError('')
    } catch (reason) {
      setError(reason?.message || 'Unable to delete this message.')
    }
  }
  return <section className="messages-layout">
    <aside>
      <div className="conversation-search"><Search size={16}/><input placeholder="Conversations" aria-label="Search conversations"/></div>
      {orderedConversations.map((thread) => {
        const conversationOnline = isOnline(presenceByUid.get(thread.otherUid))
        const initials = thread.name.split(' ').map((part) => part[0]).join('').slice(0, 2).toUpperCase()
        return <button className={`conversation ${selected?.id === thread.id ? 'selected' : ''}`} key={thread.id} onClick={() => { onSelectConversation(thread.id); setError('') }}>
          <div className="employee-avatar">{initials}</div>
          <div><strong>{thread.name}</strong><span>{thread.latestConversation.lastMessage || 'No messages yet'}</span><small className={`presence-label ${conversationOnline ? 'online' : ''}`}>{conversationOnline ? 'Online' : 'Offline'}</small></div>
        </button>
      })}
      {orderedConversations.length === 0 && <p className="empty-state">No conversations yet.</p>}
    </aside>
    <div className="chat">
      <header><strong>{otherName}</strong><span className={`presence-label ${online ? 'online' : ''}`}>{selected ? online ? 'Online' : 'Offline' : 'Internal conversation'}</span></header>
      <div className="chat-body" ref={chatBodyRef}>
        {error && <p className="app-error" role="alert">{error}</p>}
        {messages.map((message) => <div key={`${message.conversationId}-${message.id}`} className={`bubble ${message.senderId === session.uid ? 'mine' : 'theirs'} ${message.deletedAt ? 'deleted' : ''}`}>
          <small>{message.senderId === session.uid ? session.name : otherName} · {dateLabel(message.createdAt)}</small><br/>
          {message.deletedAt ? <em>This message was deleted</em> : <>{message.text}{(session.role === 'admin' || message.senderId === session.uid) && <button className="delete-message" aria-label="Delete message" title="Delete message" onClick={() => removeMessage(message)}><Trash2 size={13}/></button>}</>}
        </div>)}
        {messages.length === 0 && <p className="empty-state">{selected ? 'No messages in this conversation yet.' : 'Choose a conversation to view messages.'}</p>}
      </div>
      <form className="chat-footer" onSubmit={send}>
        <input value={draft} onChange={(event) => setDraft(event.target.value)} placeholder={selected ? 'Write a message…' : 'Select a conversation'} disabled={!selected || sending}/>
        <button disabled={!selected || !draft.trim() || sending} aria-label="Send message"><Send size={17}/></button>
      </form>
    </div>
    {session.role === 'admin' && <NewConversation users={users} onStart={onStart}/>}
  </section>
}

function ReviewNoteModal({ title, prompt, loading, onClose, onSubmit }) {
  const [note, setNote] = useState('')
  const submit = (event) => {
    event.preventDefault()
    if (note.trim()) onSubmit(note.trim())
  }
  return <div className="modal-backdrop" onMouseDown={onClose}><section className="modal" onMouseDown={(event) => event.stopPropagation()}><form onSubmit={submit}>
    <div className="modal-heading"><div><span>Review decision</span><h2>{title}</h2></div><button type="button" className="icon-button" onClick={onClose} aria-label="Close dialog"><X size={18}/></button></div>
    <label className="review-reason">{prompt}<textarea required autoFocus value={note} onChange={(event) => setNote(event.target.value)} /></label>
    <div className="modal-actions"><button type="button" className="secondary" disabled={loading} onClick={onClose}>Cancel</button><button className="reject-button" type="submit" disabled={loading || !note.trim()}>{loading ? 'Saving…' : 'Confirm decision'}</button></div>
  </form></section></div>
}

function NotificationCenter({ notifications, loading, onClose, onOpen }) {
  const ordered = [...notifications].sort((a, b) => timestampMillis(b.createdAt) - timestampMillis(a.createdAt))
  return <section className="notification-popover" aria-label="Notifications">
    <div className="notification-heading"><strong>Notifications</strong><button disabled={loading} onClick={onClose} aria-label="Close notifications"><X size={15}/></button></div>
    {ordered.length === 0 ? <p className="empty-state">No notifications yet.</p> : ordered.slice(0, 12).map((notification) => <button className={`notification-item ${notification.read ? 'read' : 'unread'}`} key={notification.id} onClick={() => onOpen(notification)}>
      <span className={`notice-dot ${notification.read ? '' : 'blue'}`}/><b>{notification.title || 'Notification'}</b><span>{notification.message || ''}</span><small>{dateLabel(notification.createdAt)}</small>
    </button>)}
  </section>
}

function NewConversation({ users, onStart }) {
  const [recipientId, setRecipientId] = useState('')
  const [message, setMessage] = useState('')
  const [open, setOpen] = useState(false)
  const [loading, setLoading] = useState(false)
  const submit = async (event) => {
    event.preventDefault()
    setLoading(true)
    try {
      if (await onStart({ recipientId, message })) {
        setMessage('')
        setRecipientId('')
        setOpen(false)
      }
    } finally {
      setLoading(false)
    }
  }
  return <div className="new-conversation"><button className="primary" disabled={loading} onClick={() => setOpen(!open)}>New message</button>{open && <form onSubmit={submit}><select value={recipientId} onChange={(event) => setRecipientId(event.target.value)} required disabled={loading}><option value="">Select employee</option>{users.filter((user) => user.role === 'employee' && user.status !== 'disabled').map((user) => <option key={user.id} value={user.id}>{user.name || user.email}</option>)}</select><textarea value={message} onChange={(event) => setMessage(event.target.value)} required placeholder="Write your message" disabled={loading}/><button className="primary" type="submit" disabled={loading}>{loading ? 'Starting…' : 'Start conversation'}</button></form>}</div>
}

function reportValue(value) {
  if (value == null) return ''
  if (typeof value?.toDate === 'function') return value.toDate().toLocaleString()
  if (Array.isArray(value)) return value.map(reportValue).join(', ')
  if (typeof value === 'object') return JSON.stringify(value)
  return String(value)
}

function Reports({ preview, onClosePreview, onPrint, onExport }) {
  const reports = [
    ['paymentRecords', 'Payment records', 'Approved, pending and rejected records'],
    ['accounts', 'Accounts', 'Account directory and status'],
    ['tasks', 'Tasks', 'Assignments, priorities and due dates'],
  ]
  const columns = preview
    ? [...new Set(preview.records.flatMap((record) => Object.keys(record)))]
      .filter((key) => !['history', 'metadata', 'proposedChanges'].includes(key))
      .slice(0, 10)
    : []
  return <><div className="report-cards">{reports.map(([key, title, description]) => <article key={key}><FileText/><div><h3>{title}</h3><p>{description}</p></div><div className="inline-actions"><button className="filter-button" onClick={() => onPrint(key)}>Preview / PDF</button><button className="filter-button" onClick={() => onExport(key)}>Export CSV</button></div></article>)}</div><section className="panel"><p>Reports use currently authorized Firestore records, limited to 5,000 rows. CSV exports contain full record fields; print reports are formatted for saving as PDF.</p></section>{preview && <section className="print-preview"><div className="print-actions"><button className="primary" onClick={() => window.print()}>Print / Save as PDF</button><button className="secondary" onClick={onClosePreview}>Close preview</button></div><header><h2>{reports.find(([key]) => key === preview.name)?.[1] || preview.name}</h2><p>{preview.records.length} records · Generated {preview.generatedAt.toLocaleString()}</p></header><div className="table-wrap"><table><thead><tr>{columns.map((column) => <th key={column}>{column}</th>)}</tr></thead><tbody>{preview.records.map((record, index) => <tr key={record.id || index}>{columns.map((column) => <td key={column}>{reportValue(record[column])}</td>)}</tr>)}</tbody></table></div></section>}</>
}
function SettingsPage({ settings, loading, onSave, onReset, onRestore, onDeleteChats }) {
  const [name, setName] = useState(settings.name || 'TRX FLOW')
  const [currency, setCurrency] = useState(settings.currency || 'USD')
  const [resetStatus, setResetStatus] = useState(null)
  const [resetStatusError, setResetStatusError] = useState('')
  const [chatDeleteStatus, setChatDeleteStatus] = useState('')

  useEffect(() => {
    getWorkspaceResetStatus()
      .then(setResetStatus)
      .catch((error) => setResetStatusError(error.message || 'Could not load reset status.'))
  }, [])

  const startReset = async () => {
    if (!window.confirm('Archive all conversations, payment records, amendments, tasks, reports, and chat notifications? You can restore them later.')) return
    if (window.prompt('Type ARCHIVE to confirm this workspace reset.') !== 'ARCHIVE') return
    const status = await onReset()
    if (status) setResetStatus(status)
  }

  const restoreReset = async () => {
    if (!window.confirm('Restore the records archived by the most recent workspace reset?')) return
    const status = await onRestore()
    if (status) setResetStatus(status)
  }

  const deleteChats = async () => {
    if (!window.confirm('Permanently delete every conversation, message, and chat notification? This cannot be undone. Other workspace data will not be changed.')) return
    if (window.prompt('Type DELETE to permanently remove all chats.') !== 'DELETE') return
    setChatDeleteStatus('')
    const counts = await onDeleteChats()
    if (counts) {
      setChatDeleteStatus(
        `Permanently deleted ${counts.deletedConversations} conversations, `
        + `${counts.deletedMessages} messages, and ${counts.deletedNotifications} chat notifications.`,
      )
    }
  }

  const resetIsPending = resetStatus?.batchId && resetStatus.status !== 'restored'
  const countsSummary = Object.entries(resetStatus?.counts || {})
    .map(([collectionName, count]) => `${count} ${collectionName}`)
    .join(', ')

  return <section className="settings-grid">
    <form className="panel" onSubmit={(event) => { event.preventDefault(); onSave({ name, currency }) }}>
      <h3>Organization</h3>
      <label>System name<input value={name} onChange={(event) => setName(event.target.value)} required/></label>
      <label>Default currency<select value={currency} onChange={(event) => setCurrency(event.target.value)}><option value="USD">USD — US Dollar</option><option value="EUR">EUR — Euro</option><option value="GBP">GBP — Pound Sterling</option></select></label>
      <button className="primary" disabled={loading}>Save changes</button>
    </form>
    <article className="panel">
      <h3>Free Firebase services</h3>
      <div className="setting-row"><div><strong>Authentication</strong><span>Email/password provider (enable in Firebase Console)</span></div></div>
      <div className="setting-row"><div><strong>Firestore</strong><span>Within Firebase Spark daily quotas</span></div></div>
      <div className="setting-row"><div><strong>Files and server automation</strong><span>Not included on Spark; file uploads and automatic reminders are unavailable.</span></div></div>
    </article>
    <article className="panel workspace-reset">
      <h3>Reset workspace data</h3>
      <p>Archives conversations and messages, payment records, amendments, tasks, reports, and chat notifications. Nothing is permanently deleted. Users, accounts, organization settings, and audit logs are kept. Keep this page open until the operation finishes.</p>
      {resetStatusError && <p className="app-error" role="alert">{resetStatusError}</p>}
      {resetStatus && <p className="workspace-reset-status">Last reset: {resetStatus.status}{countsSummary ? ` · ${countsSummary}` : ''}</p>}
      <div className="inline-actions">
        <button className="reject-button" disabled={loading || resetIsPending} onClick={startReset}>Archive workspace data</button>
        {resetIsPending && <button className="restore-button" disabled={loading} onClick={restoreReset}>Restore last reset</button>}
      </div>
    </article>
    <article className="panel workspace-reset">
      <h3>Permanently delete all chats</h3>
      <p>Deletes all conversations, their messages, and related chat notifications permanently. This cannot be undone. Restore any pending workspace reset first. Payment records, amendments, tasks, reports, users, and settings are not affected.</p>
      {chatDeleteStatus && <p className="workspace-reset-status" role="status">{chatDeleteStatus}</p>}
      <button className="reject-button" disabled={loading || resetIsPending} onClick={deleteChats}>Permanently delete all chats</button>
    </article>
  </section>
}
function Health({ firebaseEnabled, dataError, lastSync }) { const services=[['Firebase Authentication',firebaseEnabled ? 'Configured' : 'Unavailable'],['Firestore Database',dataError ? 'Degraded' : 'Configured'],['Firebase Hosting','Deploy separately'],['Last successful sync',lastSync ? lastSync.toLocaleTimeString() : 'Waiting']]; return <section className="health-grid">{services.map(([name,status])=><article className="panel health-card" key={name}><div className="health-icon"><CheckCircle2 size={20}/></div><div><h3>{name}</h3><p>{status}</p></div></article>)}</section> }
