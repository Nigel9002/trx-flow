import { useEffect, useMemo, useRef, useState } from 'react'
import {
  EmailAuthProvider, TotpMultiFactorGenerator, getMultiFactorResolver, multiFactor,
  onAuthStateChanged, reauthenticateWithCredential, sendEmailVerification,
  sendPasswordResetEmail, signInWithEmailAndPassword, signOut,
} from 'firebase/auth'
import { doc, getDoc, onSnapshot } from 'firebase/firestore'
import { auth, db, firebaseEnabled } from './firebase'
import './TrxFlowEnhancements.css'
import {
  archiveAmendment, archivePaymentRecord, createAccount, createAmendment, createConversation,
  createEmployeeAccount, createPaymentRecord, createTask, dateLabel, deleteConversationMessage,
  downloadCsv, getWorkspaceResetStatus, listReportData, markNotificationRead, markPresence,
  permanentlyDeleteWorkspaceData, recordReportExport, resetWorkspaceData, restoreWorkspaceData,
  resubmitPaymentCorrection, reviewAmendment, reviewPayment, saveOrganizationSettings, sendConversationMessage,
  subscribeToCollection, subscribeToMessages, subscribeToOrganizationSettings, updateAccount,
  updateTaskStatus, updateUserStatus,
} from './services/data'
import { findPossiblePaymentDuplicates } from './services/payment-duplicates'
import {
  LayoutDashboard, Users, Building2, ReceiptText, ClipboardCheck,
  MessageSquare, FileText, Settings, Activity, Search, Sun, Moon,
  Plus, ArrowUpRight, MoreHorizontal, CheckCircle2, Clock3,
  X, Menu, ChevronDown, ShieldCheck, Send, Bell, Trash2, History
} from 'lucide-react'
import { Area, AreaChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'

const EMPTY_MESSAGES = []

function Login({ onLogin, onResetPassword, startupError }) {
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [totpCode, setTotpCode] = useState('')
  const [resolver, setResolver] = useState(null)
  const [show, setShow] = useState(false)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)

  const submit = async (e) => {
    e.preventDefault()
    setError('')
    setLoading(true)
    try {
      if (resolver) {
        const hint = resolver.hints.find((factor) => factor.factorId === TotpMultiFactorGenerator.FACTOR_ID)
        if (!hint) throw new Error('This account has no supported authenticator-app factor. Contact an administrator.')
        const credential = await resolver.resolveSignIn(
          TotpMultiFactorGenerator.assertionForSignIn(hint.uid, totpCode.trim()),
        )
        await onLogin({ credential })
      } else {
        await onLogin({ email, password })
      }
    } catch (caught) {
      const code = caught?.code || ''
      if (!resolver && code === 'auth/multi-factor-auth-required') {
        const nextResolver = getMultiFactorResolver(auth, caught)
        if (nextResolver.hints.some((factor) => factor.factorId === TotpMultiFactorGenerator.FACTOR_ID)) {
          setResolver(nextResolver)
          setPassword('')
          setTotpCode('')
          return
        }
        setError('This account uses an unsupported second factor. Contact an administrator.')
        return
      }
      if (resolver) setTotpCode('')
      else setPassword('')
      const message = code === 'auth/invalid-credential' || code === 'auth/wrong-password'
          ? 'Email or password is incorrect.'
          : code === 'auth/invalid-verification-code'
            ? 'That authenticator code is invalid or expired. Try the current six-digit code.'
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
        {!resolver && <>
          <label>Email address<input type="email" value={email} onChange={e => setEmail(e.target.value)} required /></label>
          <label>Password<div className="password-wrap"><input type={show ? 'text' : 'password'} value={password} onChange={e => setPassword(e.target.value)} placeholder="Enter your password" required /><button type="button" onClick={() => setShow(!show)}>{show ? 'Hide' : 'Show'}</button></div></label>
          <div className="login-options"><span className="login-hint">Authorized staff only</span><button type="button" className="link-button" onClick={() => onResetPassword(email)}>Forgot password?</button></div>
        </>}
        {resolver && <>
          <p className="form-help">Enter the current six-digit code from your authenticator app.</p>
          <label>Authenticator code<input inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6} value={totpCode} onChange={(event) => setTotpCode(event.target.value)} required /></label>
          <button type="button" className="link-button" onClick={() => { setResolver(null); setTotpCode(''); setError('') }}>Back to password sign in</button>
        </>}
        {displayError && <div className="login-error" role="alert">{displayError}</div>}
        <button className="primary login-submit" type="submit" disabled={loading}>{loading ? 'Signing in...' : resolver ? 'Verify and sign in' : 'Sign in'} <ArrowUpRight size={17}/></button>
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

function localDateKey(date = new Date()) {
  const year = date.getFullYear()
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
}

function paymentDateKey(record) {
  if (typeof record.date === 'string' && record.date) return record.date
  const createdAt = timestampMillis(record.createdAt)
  return createdAt ? localDateKey(new Date(createdAt)) : ''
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
    amendments: [], notifications: [], presence: [], auditLogs: [], backupRuns: [],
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
    const sources = [
      'accounts', 'paymentRecords', 'tasks', 'users', 'conversations', 'amendments',
      'notifications', 'presence', ...(session.role === 'admin' ? ['auditLogs', 'backupRuns'] : []),
    ]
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

  const handleLogin = async ({ email, password, credential: resolvedCredential }) => {
    setAuthStartupError('')
    if (!firebaseEnabled) {
      throw new Error('Firebase is not configured. Add the project settings to .env and restart the app.')
    }

    const credential = resolvedCredential || await signInWithEmailAndPassword(auth, email, password)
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
    ['Audit History', History], ['Reports', FileText], ['Settings', Settings], ['System Health', Activity],
    ['Security', ShieldCheck],
  ]
  const adminOnly = new Set(['Employees', 'Audit History', 'Reports', 'Settings', 'System Health'])
  const nav = allNav.filter(([label]) => session.role === 'admin' || !adminOnly.has(label))

  const filteredAccounts = data.accounts.filter(a =>
    (session.role === 'admin' || a.status !== 'Archived')
    && `${a.id} ${a.name} ${a.assignedToName || ''}`.toLowerCase().includes(search.toLowerCase()),
  )
  const searchedPayments = data.paymentRecords.filter((record) =>
    `${record.id} ${record.accountId} ${record.accountName} ${record.referenceNumber} ${record.createdBy} ${record.createdByName} ${record.date} ${record.status}`
      .toLowerCase().includes(search.toLowerCase()))
  const filteredPayments = searchedPayments.filter((record) => !record.archivedAt)
  const activeAmendments = data.amendments.filter((amendment) => !amendment.archivedAt)
  const activeTasks = data.tasks.filter((task) => !task.archivedAt)
  const activeConversations = data.conversations.filter((conversation) => !conversation.archivedAt)
  const activeNotifications = data.notifications.filter((notification) => !notification.archivedAt)
  const searchedAmendments = data.amendments.filter((amendment) =>
    `${amendment.id} ${amendment.referenceNumber} ${amendment.originalRecordId} ${amendment.reason} ${amendment.status}`
      .toLowerCase().includes(search.toLowerCase()))
  const searchResults = search.trim() ? [
    ...data.accounts.map((item) => ({ type: 'Account', title: item.name, target: 'Accounts', text: `${item.id} ${item.name}` })),
    ...filteredPayments.map((item) => ({ type: 'Payment', title: item.referenceNumber || item.id.slice(0, 8), target: 'Payment Records', text: `${item.referenceNumber} ${item.accountName} ${item.status}` })),
    ...activeAmendments.map((item) => ({ type: 'Amendment', title: item.referenceNumber || item.originalRecordId, target: 'Amendments', text: `${item.referenceNumber} ${item.originalRecordId} ${item.reason} ${item.status}` })),
    ...data.users.map((item) => ({ type: 'Employee', title: item.name || item.email, target: 'Employees', text: `${item.name} ${item.email}` })),
    ...activeTasks.map((item) => ({ type: 'Task', title: item.title, target: 'Tasks', text: `${item.title} ${item.description}` })),
    ...activeConversations.map((item) => ({ type: 'Message', title: item.lastMessage, target: 'Messages', text: item.lastMessage })),
    ...(session.role === 'admin' ? data.auditLogs.map((item) => ({
      type: 'Audit event', title: item.action, target: 'Audit History',
      text: `${item.action} ${item.targetId} ${item.actorName} ${JSON.stringify(item.metadata || {})}`,
    })) : []),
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

  const handlePermanentWorkspaceDelete = async () => {
    let counts
    const succeeded = await runAction(async () => {
      counts = await permanentlyDeleteWorkspaceData(session)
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

  const handleCreateEmployee = async ({ name, email }) => {
    let employee
    const creationSucceeded = await runAction(async () => {
      employee = await createEmployeeAccount({ name, email })
    })
    if (!creationSucceeded) return null

    const createdEmail = employee.email
    const resetEmailSent = await runAction(() => sendPasswordResetEmail(auth, createdEmail))
    return { email: createdEmail, resetEmailSent }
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
        {page === 'Payment Records' && <Payments data={searchedPayments} accounts={data.accounts.filter((account) => session.role === 'admin' || account.status !== 'Archived')} users={data.users} role={session.role} currentUid={session.uid} onReview={handleReviewPayment} onAmend={setAmendmentRecord} onCorrect={setCorrectionRecord} onArchive={handleArchivePayment} loading={actionLoading} />}
        {page === 'Amendments' && <Amendments data={searchedAmendments} users={data.users} role={session.role} search={search} onReview={handleReviewAmendment} onArchive={handleArchiveAmendment} loading={actionLoading} />}
        {page === 'Employees' && <Employees data={data.users.filter((person) => `${person.name} ${person.email}`.toLowerCase().includes(search.toLowerCase()))} presence={data.presence} onCreate={handleCreateEmployee} onReset={(email) => runAction(() => resetEmployeePassword(email))} onStatus={handleUserStatus} loading={actionLoading} />}
        {page === 'Tasks' && <Tasks data={activeTasks.filter((task) => `${task.title} ${task.description}`.toLowerCase().includes(search.toLowerCase()))} employees={data.users} role={session.role} onStatus={(task, status) => runAction(() => updateTaskStatus(task, status, session))} />}
        {page === 'Messages' && <Messages conversations={activeConversations} users={data.users} presence={data.presence} session={session} selectedId={selectedConversationId} onSelectConversation={setSelectedConversationId} onStart={(form) => runAction(() => handleCreate(form))} onDelete={(conversationId, message) => runAction(() => deleteConversationMessage(conversationId, message, session))} />}
        {page === 'Audit History' && <AuditHistory data={data.auditLogs} search={search} />}
        {page === 'Security' && <SecurityPage user={auth?.currentUser} onPasswordReset={() => runAction(() => handleResetPassword(session.email))} />}
        {page === 'Reports' && <Reports preview={reportPreview} onClosePreview={() => setReportPreview(null)} onPrint={(name) => runAction(() => handleReportPreview(name))} onExport={(name) => runAction(() => handleReportExport(name))} />}
        {page === 'Settings' && <SettingsPage
          key={`${organizationSettings.name || ''}-${organizationSettings.currency || ''}`}
          settings={organizationSettings}
          backupRuns={data.backupRuns}
          loading={actionLoading}
          onSave={(settings) => runAction(() => saveOrganizationSettings(settings, session))}
          onReset={handleWorkspaceReset}
          onRestore={handleWorkspaceRestore}
          onDeleteWorkspaceData={handlePermanentWorkspaceDelete}
        />}
        {page === 'System Health' && <Health firebaseEnabled={firebaseEnabled} dataError={dataError} lastSync={lastSync} />}
      </main>
    </div>

    {modal && <CreateModal page={page} accounts={data.accounts} employees={data.users} paymentRecords={data.paymentRecords} defaultCurrency={organizationSettings.currency || 'USD'} onClose={() => setModal(false)} onSubmit={(form) => runAction(() => handleCreate(form))} loading={actionLoading} />}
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
  const today = localDateKey()
  const activeTasks = data.tasks.filter((task) => !task.archivedAt && task.status !== 'Completed')
  const overdueTasks = activeTasks.filter((task) => task.dueDate && task.dueDate < today)
  const dueSoonTasks = activeTasks
    .filter((task) => task.dueDate && task.dueDate >= today)
    .sort((a, b) => a.dueDate.localeCompare(b.dueDate))
    .slice(0, 5)
  const pendingAmendments = data.amendments.filter((amendment) =>
    !amendment.archivedAt && amendment.status === 'Pending Review').length
  const stats = [
    ['Accounts', data.accounts.length], ['Employees', data.users.filter((user) => user.role === 'employee').length],
    ['Pending records', pending], ['Overdue tasks', overdueTasks.length],
    ['Pending amendments', pendingAmendments],
    ['Approved value', new Intl.NumberFormat(undefined, { style: 'currency', currency: 'USD', maximumFractionDigits: 0 }).format(approvedTotal)],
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
    <section className="panel due-tasks-panel"><div className="panel-heading"><div><h3>Task reminders</h3><p>{overdueTasks.length ? `${overdueTasks.length} overdue` : 'No overdue tasks'} · upcoming due dates</p></div><button className="link-button" onClick={() => setPage('Tasks')}>View tasks <ArrowUpRight size={14}/></button></div><div className="due-task-list">{overdueTasks.slice(0, 3).map((task) => <button key={task.id} onClick={() => setPage('Tasks')}><strong>{task.title}</strong><span className="status overdue">Overdue · {dateLabel(task.dueDate)}</span></button>)}{dueSoonTasks.map((task) => <button key={task.id} onClick={() => setPage('Tasks')}><strong>{task.title}</strong><span>{task.status || 'To Do'} · due {dateLabel(task.dueDate)}</span></button>)}{overdueTasks.length === 0 && dueSoonTasks.length === 0 && <p className="empty-state">No upcoming task due dates.</p>}</div></section>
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

function Payments({ data, accounts, users, role, currentUid, onReview, onAmend, onCorrect, onArchive, loading }) {
  const [status, setStatus] = useState('all')
  const [showArchived, setShowArchived] = useState(false)
  const [accountId, setAccountId] = useState('all')
  const [employeeId, setEmployeeId] = useState('all')
  const [dateFrom, setDateFrom] = useState('')
  const [dateTo, setDateTo] = useState('')
  const [page, setPage] = useState(1)
  const pageSize = 10
  const filtered = data
    .filter((record) => (showArchived || !record.archivedAt)
      && (status === 'all' || record.status === status)
      && (accountId === 'all' || record.accountId === accountId)
      && (role !== 'admin' || employeeId === 'all' || record.createdBy === employeeId)
      && (!dateFrom || paymentDateKey(record) >= dateFrom)
      && (!dateTo || paymentDateKey(record) <= dateTo))
    .sort((a, b) => timestampMillis(b.createdAt) - timestampMillis(a.createdAt))
  const visible = filtered.slice((page - 1) * pageSize, page * pageSize)
  return <section className="panel table-panel"><div className="table-toolbar"><div><h3>Payment records</h3><p>{filtered.length} records · filter and review submissions</p></div><div className="toolbar-actions">{role === 'admin' && <label className="archive-toggle"><input type="checkbox" checked={showArchived} onChange={(event) => { setShowArchived(event.target.checked); setPage(1) }}/>Show archived</label>}<select aria-label="Filter payments by status" value={status} onChange={(event) => { setStatus(event.target.value); setPage(1) }}><option value="all">All statuses</option>{['Draft', 'Pending Review', 'Approved', 'Correction Requested', 'Rejected', 'Cancelled'].map((value) => <option key={value}>{value}</option>)}</select></div></div><div className="table-search-filters"><select aria-label="Filter payments by account" value={accountId} onChange={(event) => { setAccountId(event.target.value); setPage(1) }}><option value="all">All accounts</option>{accounts.map((account) => <option key={account.id} value={account.id}>{account.name}</option>)}</select>{role === 'admin' && <select aria-label="Filter payments by employee" value={employeeId} onChange={(event) => { setEmployeeId(event.target.value); setPage(1) }}><option value="all">All employees</option>{users.filter((user) => user.role === 'employee').map((user) => <option key={user.id} value={user.id}>{user.name || user.email}</option>)}</select>}<label>From<input type="date" value={dateFrom} onChange={(event) => { setDateFrom(event.target.value); setPage(1) }}/></label><label>To<input type="date" value={dateTo} onChange={(event) => { setDateTo(event.target.value); setPage(1) }}/></label></div><PaymentTable rows={visible} users={users} role={role} currentUid={currentUid} onReview={onReview} onAmend={onAmend} onCorrect={onCorrect} onArchive={onArchive} loading={loading}/><Pagination page={page} pageSize={pageSize} total={filtered.length} onChange={setPage}/></section>
}
function Amendments({ data, users, role, onReview, onArchive, loading }) {
  const [showArchived, setShowArchived] = useState(false)
  const [status, setStatus] = useState('all')
  const visible = data.filter((amendment) => (showArchived || !amendment.archivedAt)
    && (status === 'all' || amendment.status === status))
  return <section className="panel table-panel"><div className="table-toolbar"><div><h3>Payment amendments</h3><p>{visible.length} requests · approved originals remain unchanged.</p></div><div className="toolbar-actions"><select aria-label="Filter amendments by status" value={status} onChange={(event) => setStatus(event.target.value)}><option value="all">All statuses</option>{['Pending Review', 'Approved', 'Rejected'].map((value) => <option key={value}>{value}</option>)}</select>{role === 'admin' && <label className="archive-toggle"><input type="checkbox" checked={showArchived} onChange={(event) => setShowArchived(event.target.checked)}/>Show archived</label>}</div></div><div className="table-wrap"><table><thead><tr><th>Original record</th><th>Requested by</th><th>Reason</th><th>Proposed changes</th><th>Status</th>{role === 'admin' && <th>Actions</th>}</tr></thead><tbody>{visible.map((amendment) => <tr key={amendment.id} className={amendment.archivedAt ? 'archived-row' : ''}><td>{amendment.referenceNumber || amendment.originalRecordId}</td><td>{users.find((user) => user.id === amendment.createdBy)?.name || amendment.createdBy}</td><td>{amendment.reason}</td><td>{Object.entries(amendment.proposedChanges || {}).map(([key, value]) => `${key}: ${value}`).join(', ')}</td><td><Status value={amendment.archivedAt ? 'Archived' : amendment.status}/>{amendment.reviewNote && <small className="review-note">{amendment.reviewNote}</small>}</td>{role === 'admin' && <td><div className="inline-actions">{!amendment.archivedAt && amendment.status === 'Pending Review' && <><button className="approve-button" disabled={loading} onClick={() => onReview(amendment, 'Approved')}>Approve</button><button className="reject-button" disabled={loading} onClick={() => onReview(amendment, 'Rejected')}>Reject</button></>}<button className={amendment.archivedAt ? 'restore-button' : 'archive-button'} disabled={loading} onClick={() => onArchive(amendment)}>{amendment.archivedAt ? 'Restore' : 'Archive'}</button></div></td>}</tr>)}</tbody></table>{visible.length === 0 && <p className="empty-state">No amendment requests found.</p>}</div></section>
}

function AuditHistory({ data, search }) {
  const rows = [...data]
    .sort((a, b) => timestampMillis(b.createdAt) - timestampMillis(a.createdAt))
    .filter((entry) => `${entry.actorName} ${entry.actorUid} ${entry.action} ${entry.targetId} ${JSON.stringify(entry.metadata || {})}`
      .toLowerCase().includes(search.toLowerCase()))
    .slice(0, 100)

  return <section className="panel table-panel"><div className="table-toolbar"><div><h3>Audit history</h3><p>Latest 100 recorded changes · administrator access only.</p></div></div><div className="table-wrap"><table><thead><tr><th>Time</th><th>Actor</th><th>Action</th><th>Record</th><th>Details</th></tr></thead><tbody>{rows.map((entry) => <tr key={entry.id}><td>{new Date(timestampMillis(entry.createdAt)).toLocaleString()}</td><td>{entry.actorName || 'System'}</td><td><code>{entry.action}</code></td><td>{entry.targetId || '—'}</td><td><code className="audit-details">{JSON.stringify(entry.metadata || {})}</code></td></tr>)}</tbody></table>{rows.length === 0 && <p className="empty-state">{data.length ? 'No audit events match the search.' : 'No audit events are available yet. Cloud Functions must be deployed to record future activity.'}</p>}</div></section>
}

function Employees({ data, presence, onCreate, onReset, onStatus, loading }) {
  const [creating, setCreating] = useState(false)
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [createNotice, setCreateNotice] = useState('')
  const employees = data.filter((person) => person.role === 'employee')
  const presenceByUid = new Map(presence.map((entry) => [entry.id, entry]))
  const submit = async (event) => {
    event.preventDefault()
    setCreateNotice('')
    const result = await onCreate({ name, email })
    if (!result) return
    setName('')
    setEmail('')
    setCreating(false)
    setCreateNotice(result.resetEmailSent
      ? `Employee ${result.email} was added and sent a password setup email.`
      : `Employee ${result.email} was added, but the setup email failed. Use Send password reset in their row.`)
  }

  return <>
    <section className="panel">
      <h3>Managing staff access</h3>
      <p>Adding employees uses a server-verified Cloud Function and sends a password setup email. Blocking a user disables access under the Firestore rules; it does not delete their Firebase Authentication account.</p>
    </section>
    <section className="panel table-panel">
      <div className="table-toolbar">
        <div><h3>Team members</h3><p>{employees.length} employees</p></div>
        <button className="primary" disabled={loading} onClick={() => { setCreateNotice(''); setCreating(!creating) }}>
          {creating ? 'Cancel' : 'Add employee'}
        </button>
      </div>
      {createNotice && <p className="workspace-reset-status" role="status">{createNotice}</p>}
      {creating && <form className="employee-create-form" onSubmit={submit}>
        <label>Full name<input autoComplete="name" maxLength={120} required value={name} onChange={(event) => setName(event.target.value)}/></label>
        <label>Email address<input type="email" autoComplete="email" required value={email} onChange={(event) => setEmail(event.target.value)}/></label>
        <button className="primary" disabled={loading}>{loading ? 'Creating…' : 'Create employee and send setup email'}</button>
      </form>}
      <div className="table-wrap"><table><thead><tr><th>Employee</th><th>Employee ID</th><th>Presence</th><th>Status</th><th>Access</th></tr></thead><tbody>{employees.map((employee) => <tr key={employee.id}><td><div className="employee"><div className="employee-avatar">{(employee.name || employee.email || 'U').split(' ').map((part) => part[0]).join('')}</div><div><strong>{employee.name || 'Employee'}</strong><span>{employee.email}</span></div></div></td><td>{employee.id.slice(0, 8)}</td><td><Status value={isOnline(presenceByUid.get(employee.id)) ? 'Online' : 'Offline'}/></td><td><Status value={employee.status === 'disabled' ? 'Inactive' : 'Active'}/></td><td><div className="inline-actions"><button className={employee.status === 'disabled' ? 'restore-button' : 'reject-button'} disabled={loading} onClick={() => onStatus(employee)}>{employee.status === 'disabled' ? 'Unblock' : 'Block'}</button><button disabled={loading || !employee.email} onClick={() => onReset(employee.email)}>Send password reset</button></div></td></tr>)}</tbody></table>{employees.length === 0 && <p className="empty-state">No employees found.</p>}</div>
    </section>
  </>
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

function CreateModal({ page, accounts, employees, paymentRecords, defaultCurrency, onClose, onSubmit, loading }) {
  const [values, setValues] = useState({ currency: defaultCurrency, type: 'Business', priority: 'Normal' })
  const [duplicatesAcknowledged, setDuplicatesAcknowledged] = useState(false)
  const set = (key) => (event) => {
    setValues((current) => ({ ...current, [key]: event.target.value }))
    setDuplicatesAcknowledged(false)
  }
  const isAccount = page === 'Accounts'
  const isPayment = page === 'Payment Records'
  const duplicates = isPayment ? findPossiblePaymentDuplicates(values, paymentRecords) : []
  const title = isAccount ? 'Create account' : isPayment ? 'Add payment record' : 'Create task'
  const submit = (event) => {
    event.preventDefault()
    if (duplicates.length && !duplicatesAcknowledged) {
      setDuplicatesAcknowledged(true)
      return
    }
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
    {duplicates.length > 0 && <div className="duplicate-warning" role="status"><strong>Possible duplicate payment record</strong><span>Review these matches before submitting:</span>{duplicates.slice(0, 3).map((record) => <small key={record.id}>{record.referenceNumber || record.id} · {record.currency || 'USD'} {record.amount} · {dateLabel(record.date || record.createdAt)}</small>)}</div>}
    <div className="modal-actions"><button type="button" className="secondary" onClick={onClose}>Cancel</button><button className="primary" type="submit" disabled={loading}>{loading ? 'Saving…' : duplicates.length && !duplicatesAcknowledged ? 'Review duplicates' : duplicates.length ? 'Submit anyway' : 'Create'}</button></div>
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
function SettingsPage({ settings, backupRuns, loading, onSave, onReset, onRestore, onDeleteWorkspaceData }) {
  const [name, setName] = useState(settings.name || 'TRX FLOW')
  const [currency, setCurrency] = useState(settings.currency || 'USD')
  const [resetStatus, setResetStatus] = useState(null)
  const [resetStatusError, setResetStatusError] = useState('')
  const [permanentDeleteStatus, setPermanentDeleteStatus] = useState('')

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

  const deleteWorkspaceData = async () => {
    if (!window.confirm('Permanently delete all workspace data: conversations and messages, payment records, amendments, tasks and attachments, reports, exports, notifications, and task reminders? Users, accounts, settings, and audit history will be kept. This cannot be undone.')) return
    if (window.prompt('Type DELETE to permanently remove all workspace data.') !== 'DELETE') return
    setPermanentDeleteStatus('')
    const counts = await onDeleteWorkspaceData()
    if (counts) {
      const summary = Object.entries(counts)
        .filter(([, count]) => count > 0)
        .map(([name, count]) => `${count} ${name}`)
        .join(', ')
      setPermanentDeleteStatus(`Permanently deleted${summary ? `: ${summary}` : ' no records were found'}.`)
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
      <h3>Firebase services</h3>
      <div className="setting-row"><div><strong>Authentication</strong><span>Email/password provider (enable in Firebase Console)</span></div></div>
      <div className="setting-row"><div><strong>Firestore</strong><span>App data and administrator audit history</span></div></div>
      <div className="setting-row"><div><strong>Cloud Functions</strong><span>Employee provisioning, audit triggers, and reminders require deployment on Blaze</span></div></div>
      <div className="setting-row"><div><strong>Scheduled backups</strong><span>Daily at 02:00 UTC · 30-day retention · Cloud billing and Storage required</span></div></div>
      <p className="form-help">{backupRuns.length ? `Latest backup request: ${backupRuns[0].status} · ${dateLabel(backupRuns[0].createdAt)}` : 'No backup requests have been recorded yet. Deploy the scheduled backup function to enable them.'}</p>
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
      <h3>Permanently delete workspace data</h3>
      <p>Permanently deletes conversations and messages, payment records, amendments, tasks and their attachment files, reports, exports, notifications, and task reminders. This cannot be undone. Users, accounts, organization settings, and audit history are kept. Restore any pending workspace reset first.</p>
      {permanentDeleteStatus && <p className="workspace-reset-status" role="status">{permanentDeleteStatus}</p>}
      <button className="reject-button" disabled={loading || resetIsPending} onClick={deleteWorkspaceData}>Permanently delete workspace data</button>
    </article>
  </section>
}

function SecurityPage({ user, onPasswordReset }) {
  const [password, setPassword] = useState('')
  const [code, setCode] = useState('')
  const [secret, setSecret] = useState(null)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  const [loading, setLoading] = useState(false)
  const factors = user ? multiFactor(user).enrolledFactors : []
  const totpFactor = factors.find((factor) => factor.factorId === TotpMultiFactorGenerator.FACTOR_ID)

  const startEnrollment = async () => {
    setError('')
    setMessage('')
    setLoading(true)
    try {
      if (!user || !user.email) throw new Error('Your Firebase account does not have an email address.')
      if (!user.emailVerified) {
        await sendEmailVerification(user)
        setMessage('Verify your email using the link we sent, then sign in again before setting up MFA.')
        return
      }
      await reauthenticateWithCredential(user, EmailAuthProvider.credential(user.email, password))
      const session = await multiFactor(user).getSession()
      const nextSecret = await TotpMultiFactorGenerator.generateSecret(session)
      setSecret(nextSecret)
      setCode('')
      setPassword('')
    } catch (caught) {
      const codeValue = caught?.code || ''
      setError(codeValue === 'auth/operation-not-allowed'
        ? 'TOTP is not enabled for this Firebase project yet. Enable TOTP MFA in Firebase Authentication with Identity Platform.'
        : codeValue === 'auth/requires-recent-login' || codeValue === 'auth/multi-factor-auth-required'
          ? 'Sign out and sign back in, then try setting up the authenticator again.'
          : caught.message || 'Could not start authenticator setup.')
    } finally {
      setLoading(false)
    }
  }

  const finishEnrollment = async (event) => {
    event.preventDefault()
    setError('')
    setMessage('')
    setLoading(true)
    try {
      if (!secret || !user) throw new Error('Start authenticator setup first.')
      await multiFactor(user).enroll(
        TotpMultiFactorGenerator.assertionForEnrollment(secret, code.trim()),
        'Authenticator app',
      )
      setSecret(null)
      setCode('')
      setMessage('Authenticator app enabled for this account.')
    } catch (caught) {
      setError(caught.message || 'Could not verify the authenticator code.')
    } finally {
      setLoading(false)
    }
  }

  const removeFactor = async () => {
    if (!user || !totpFactor || !window.confirm('Disable authenticator-app MFA for this account?')) return
    setError('')
    setMessage('')
    setLoading(true)
    try {
      await multiFactor(user).unenroll(totpFactor.uid)
      setMessage('Authenticator-app MFA was disabled.')
    } catch (caught) {
      setError(caught?.code === 'auth/user-token-expired'
        ? 'Your session expired while disabling MFA. Sign in again and retry.'
        : caught.message || 'Could not disable authenticator-app MFA.')
    } finally {
      setLoading(false)
    }
  }

  return <section className="settings-grid security-grid">
    <article className="panel">
      <h3>Authenticator-app MFA</h3>
      <p>Use a time-based one-time password from an authenticator app at sign-in. MFA secrets stay in this browser during setup and are never saved in Firestore.</p>
      <div className="setting-row"><div><strong>Account</strong><span>{user?.email || 'Unavailable'}</span></div><Status value={user?.emailVerified ? 'Verified' : 'Unverified'}/></div>
      {totpFactor
        ? <><div className="setting-row"><div><strong>Second factor</strong><span>{totpFactor.displayName || 'Authenticator app'} is enabled</span></div><Status value="Active"/></div><button className="reject-button" disabled={loading} onClick={removeFactor}>Disable MFA</button></>
        : !secret
          ? <form className="security-form" onSubmit={(event) => { event.preventDefault(); startEnrollment() }}>
              {user?.emailVerified && <label>Current password<input type="password" autoComplete="current-password" value={password} onChange={(event) => setPassword(event.target.value)} required/></label>}
            <button className="primary" disabled={loading}>{loading ? 'Starting…' : user?.emailVerified ? 'Set up authenticator' : 'Send verification email'}</button>
          </form>
          : <form className="security-form" onSubmit={finishEnrollment}>
            <p className="form-help">In your authenticator app, add an account using this key. Keep it private.</p>
            <code className="totp-secret">{secret.secretKey}</code>
            <label>Six-digit code<input inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6} value={code} onChange={(event) => setCode(event.target.value)} required/></label>
            <div className="inline-actions"><button type="button" className="secondary" onClick={() => setSecret(null)}>Cancel setup</button><button className="primary" disabled={loading}>{loading ? 'Verifying…' : 'Verify and enable'}</button></div>
          </form>}
      {error && <p className="app-error" role="alert">{error}</p>}
      {message && <p className="workspace-reset-status" role="status">{message}</p>}
    </article>
    <article className="panel">
      <h3>Account recovery</h3>
      <p>Send a password reset link to the email address on your signed-in account. If you lose your authenticator, an administrator must help recover access.</p>
      <button className="secondary" disabled={!user?.email} onClick={onPasswordReset}>Send password reset email</button>
    </article>
  </section>
}

function Health({ firebaseEnabled, dataError, lastSync }) { const services=[['Firebase Authentication',firebaseEnabled ? 'Configured' : 'Unavailable'],['Firestore Database',dataError ? 'Degraded' : 'Configured'],['Firebase Hosting','Deploy separately'],['Last successful sync',lastSync ? lastSync.toLocaleTimeString() : 'Waiting']]; return <section className="health-grid">{services.map(([name,status])=><article className="panel health-card" key={name}><div className="health-icon"><CheckCircle2 size={20}/></div><div><h3>{name}</h3><p>{status}</p></div></article>)}</section> }
