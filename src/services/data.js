import {
  collection,
  doc,
  documentId,
  addDoc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  startAfter,
  runTransaction,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore'
import { db, functions } from '../firebase'
import { serializeCsv } from './csv'
import { httpsCallable } from 'firebase/functions'

export async function createEmployeeAccount({ name, email }) {
  if (!functions) throw new Error('Firebase Functions is not configured.')
  const createEmployee = httpsCallable(functions, 'createEmployee')
  const result = await createEmployee({ name, email })
  return result.data
}

export function subscribeToCollection(name, { role, uid }, onData, onError) {
  if (!db) {
    onError(new Error('Firebase is not configured.'))
    return () => {}
  }

  const collectionRef = collection(db, name)
  if (role !== 'admin') {
    let constraints
    if (name === 'accounts') constraints = [
      where('assignedEmployees', 'array-contains', uid),
      where('status', 'in', ['Active', 'Inactive', 'Review']),
    ]
    else if (name === 'paymentRecords') constraints = [where('createdBy', '==', uid)]
    else if (name === 'tasks') constraints = [where('assignedTo', '==', uid)]
    else if (name === 'users') constraints = [where(documentId(), '==', uid)]
    else if (name === 'conversations') constraints = [where('participants', 'array-contains', uid)]
    else if (name === 'amendments') constraints = [where('createdBy', '==', uid)]
    else if (name === 'notifications') constraints = [where('userId', '==', uid)]
    else if (name === 'presence') constraints = []
    else if (name === 'reports' || name === 'exportHistory' || name === 'settings') {
      onData([])
      return () => {}
    }
    else {
      onData([])
      return () => {}
    }

    const userQuery = constraints.length ? query(collectionRef, ...constraints) : collectionRef
    return onSnapshot(userQuery, (snapshot) => {
      onData(snapshot.docs.map((entry) => ({ id: entry.id, ...entry.data() })))
    }, onError)
  }

  const adminQuery = name === 'conversations'
    ? query(collectionRef, where('participants', 'array-contains', uid))
    : name === 'notifications'
      ? query(collectionRef, where('userId', '==', uid))
      : name === 'auditLogs' || name === 'backupRuns'
        ? query(collectionRef, orderBy('createdAt', 'desc'), limit(100))
      : collectionRef

  return onSnapshot(adminQuery, (snapshot) => {
    onData(snapshot.docs.map((entry) => ({ id: entry.id, ...entry.data() })))
  }, onError)
}

export async function createAccount(data, actor) {
  const accountRef = doc(collection(db, 'accounts'))
  const batch = writeBatch(db)
  batch.set(accountRef, {
    ...data,
    assignedEmployees: data.assignedEmployees || [],
    status: data.status || 'Active',
    createdBy: actor.uid,
    updatedBy: actor.uid,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  })
  await batch.commit()
}

export async function updateAccount(account, data, actor) {
  const accountRef = doc(db, 'accounts', account.id)
  const batch = writeBatch(db)
  batch.update(accountRef, { ...data, updatedBy: actor.uid, updatedAt: serverTimestamp() })
  await batch.commit()
}

export async function updateUserStatus(user, status, actor) {
  if (actor.role !== 'admin') throw new Error('Only administrators can change user access.')
  if (user.id === actor.uid) throw new Error('You cannot block your own administrator account.')
  if (!['active', 'disabled'].includes(status)) throw new Error('Choose a valid user access status.')
  await updateDoc(doc(db, 'users', user.id), {
    status,
    updatedBy: actor.uid,
    updatedAt: serverTimestamp(),
  })
}

export async function createPaymentRecord(data, actor) {
  const paymentRef = doc(collection(db, 'paymentRecords'))
  const batch = writeBatch(db)
  batch.set(paymentRef, {
    ...data,
    amount: Number(data.amount),
    createdBy: actor.uid,
    updatedBy: actor.uid,
    status: 'Pending Review',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
    history: [{ status: 'Pending Review', actorUid: actor.uid, at: new Date().toISOString() }],
  })
  await batch.commit()
}

export async function reviewPayment(record, decision, actor, note = '') {
  const batch = writeBatch(db)
  const paymentRef = doc(db, 'paymentRecords', record.id)
  const status = decision === 'approve' ? 'Approved' : decision === 'correction' ? 'Correction Requested' : 'Rejected'
  batch.update(paymentRef, {
    status,
    reviewNote: note,
    approvedBy: decision === 'approve' ? actor.uid : null,
    approvedByName: decision === 'approve' ? actor.name : null,
    reviewedBy: actor.uid,
    reviewedByName: actor.name,
    approvedAt: decision === 'approve' ? serverTimestamp() : null,
    updatedAt: serverTimestamp(),
    history: [...(record.history || []), { status, actorUid: actor.uid, at: new Date().toISOString(), note }],
  })
  await batch.commit()
}

export async function archivePaymentRecord(record, actor, archived = true) {
  if (actor.role !== 'admin') throw new Error('Only administrators can archive payment records.')
  await updateDoc(doc(db, 'paymentRecords', record.id), {
    archivedAt: archived ? serverTimestamp() : null,
    archivedBy: archived ? actor.uid : null,
    updatedBy: actor.uid,
    updatedAt: serverTimestamp(),
  })
}

export async function resubmitPaymentCorrection(record, changes, actor) {
  const batch = writeBatch(db)
  batch.update(doc(db, 'paymentRecords', record.id), {
    ...changes,
    amount: Number(changes.amount),
    status: 'Pending Review',
    updatedBy: actor.uid,
    updatedAt: serverTimestamp(),
    history: [...(record.history || []), {
      status: 'Pending Review',
      actorUid: actor.uid,
      at: new Date().toISOString(),
    }],
  })
  await batch.commit()
}

export async function createAmendment(record, changes, reason, actor) {
  const amendmentRef = doc(collection(db, 'amendments'))
  const batch = writeBatch(db)
  batch.set(amendmentRef, {
    originalRecordId: record.id,
    referenceNumber: record.referenceNumber || '',
    proposedChanges: changes,
    reason,
    status: 'Pending Review',
    createdBy: actor.uid,
    createdAt: serverTimestamp(),
  })
  await batch.commit()
}

export async function reviewAmendment(amendment, status, actor, note = '') {
  const batch = writeBatch(db)
  batch.update(doc(db, 'amendments', amendment.id), {
    status,
    reviewNote: note,
    reviewedBy: actor.uid,
    reviewedByName: actor.name,
    reviewedAt: serverTimestamp(),
  })
  await batch.commit()
}

export async function archiveAmendment(amendment, actor, archived = true) {
  if (actor.role !== 'admin') throw new Error('Only administrators can archive amendments.')
  await updateDoc(doc(db, 'amendments', amendment.id), {
    archivedAt: archived ? serverTimestamp() : null,
    archivedBy: archived ? actor.uid : null,
    updatedBy: actor.uid,
    updatedAt: serverTimestamp(),
  })
}

const workspaceResetCollections = [
  'conversations', 'paymentRecords', 'amendments', 'tasks', 'reports', 'exportHistory', 'notifications',
]
const workspaceResetPageSize = 400

async function updateWorkspaceResetCollection(name, actor, batchId, restore) {
  const collectionRef = collection(db, name)
  let cursor = null
  let count = 0

  while (true) {
    const constraints = restore
      ? [where('resetBatchId', '==', batchId), limit(workspaceResetPageSize)]
      : [limit(workspaceResetPageSize)]
    if (cursor) constraints.splice(constraints.length - 1, 0, startAfter(cursor))
    const snapshot = await getDocs(query(collectionRef, ...constraints))
    if (snapshot.empty) break

    const batch = writeBatch(db)
    let writes = 0
    snapshot.docs.forEach((entry) => {
      const data = entry.data()
      if (restore) {
        batch.update(entry.ref, {
          archivedAt: null,
          archivedBy: null,
          resetBatchId: null,
          updatedBy: actor.uid,
          updatedAt: serverTimestamp(),
        })
        writes += 1
        return
      }
      if (data.archivedAt || (name === 'notifications' && !data.metadata?.conversationId)) return
      batch.update(entry.ref, {
        archivedAt: serverTimestamp(),
        archivedBy: actor.uid,
        resetBatchId: batchId,
        updatedBy: actor.uid,
        updatedAt: serverTimestamp(),
      })
      writes += 1
    })
    if (writes) await batch.commit()
    count += writes
    cursor = snapshot.docs[snapshot.docs.length - 1]
    if (snapshot.size < workspaceResetPageSize) break
  }

  return count
}

export async function getWorkspaceResetStatus() {
  const snapshot = await getDoc(doc(db, 'settings', 'workspaceReset'))
  return snapshot.exists() ? snapshot.data() : null
}

export async function resetWorkspaceData(actor) {
  if (actor.role !== 'admin') throw new Error('Only administrators can reset workspace data.')
  const resetRef = doc(db, 'settings', 'workspaceReset')
  const batchId = doc(collection(db, 'settings')).id
  await runTransaction(db, async (transaction) => {
    const snapshot = await transaction.get(resetRef)
    const previousStatus = snapshot.exists() ? snapshot.data().status : null
    if (previousStatus && previousStatus !== 'restored') {
      throw new Error('Restore the previous reset before starting another one.')
    }
    transaction.set(resetRef, {
      batchId,
      status: 'running',
      startedBy: actor.uid,
      startedAt: serverTimestamp(),
      counts: {},
      updatedBy: actor.uid,
      updatedAt: serverTimestamp(),
    })
  })

  const counts = {}
  try {
    for (const name of workspaceResetCollections) {
      counts[name] = await updateWorkspaceResetCollection(name, actor, batchId, false)
      await updateDoc(resetRef, { counts, updatedBy: actor.uid, updatedAt: serverTimestamp() })
    }
    await updateDoc(resetRef, {
      status: 'completed',
      completedAt: serverTimestamp(),
      counts,
      updatedBy: actor.uid,
      updatedAt: serverTimestamp(),
    })
  } catch (error) {
    await updateDoc(resetRef, {
      status: 'partial',
      counts,
      error: error.message || 'An unknown error interrupted the reset.',
      updatedBy: actor.uid,
      updatedAt: serverTimestamp(),
    })
    throw new Error(`Reset stopped partway through. Restore the partial reset from Settings. ${error.message}`)
  }
  return { batchId, status: 'completed', counts }
}

export async function restoreWorkspaceData(actor) {
  if (actor.role !== 'admin') throw new Error('Only administrators can restore workspace data.')
  const resetRef = doc(db, 'settings', 'workspaceReset')
  const snapshot = await getDoc(resetRef)
  if (!snapshot.exists() || !snapshot.data().batchId
    || !['running', 'completed', 'partial', 'restoring', 'restore-partial'].includes(snapshot.data().status)) {
    throw new Error('There is no restorable workspace reset.')
  }
  const { batchId } = snapshot.data()
  await updateDoc(resetRef, { status: 'restoring', updatedBy: actor.uid, updatedAt: serverTimestamp() })

  try {
    for (const name of workspaceResetCollections) {
      await updateWorkspaceResetCollection(name, actor, batchId, true)
    }
    await updateDoc(resetRef, {
      status: 'restored',
      restoredAt: serverTimestamp(),
      updatedBy: actor.uid,
      updatedAt: serverTimestamp(),
      error: null,
    })
  } catch (error) {
    await updateDoc(resetRef, {
      status: 'restore-partial',
      error: error.message || 'An unknown error interrupted restoration.',
      updatedBy: actor.uid,
      updatedAt: serverTimestamp(),
    })
    throw new Error(`Restore stopped partway through. Retry restoration from Settings. ${error.message}`)
  }
  return { batchId, status: 'restored' }
}

const permanentChatDeletePageSize = 400

async function deleteChatDocuments(collectionRef) {
  let count = 0

  while (true) {
    const snapshot = await getDocs(query(collectionRef, limit(permanentChatDeletePageSize)))
    if (snapshot.empty) break

    const batch = writeBatch(db)
    snapshot.docs.forEach((entry) => batch.delete(entry.ref))
    await batch.commit()
    count += snapshot.size
  }

  return count
}

export async function permanentlyDeleteAllChats(actor) {
  if (actor.role !== 'admin') throw new Error('Only administrators can permanently delete chats.')
  const resetStatus = await getWorkspaceResetStatus()
  if (resetStatus && resetStatus.status !== 'restored') {
    throw new Error('Restore the pending workspace reset before permanently deleting chats.')
  }

  let archivedCount = 0
  let deletedMessages = 0
  let deletedNotifications = 0
  let deletedConversations = 0
  let cursor = null
  const conversationsRef = collection(db, 'conversations')

  try {
    while (true) {
      const constraints = [limit(permanentChatDeletePageSize)]
      if (cursor) constraints.unshift(startAfter(cursor))
      const snapshot = await getDocs(query(conversationsRef, ...constraints))
      if (snapshot.empty) break

      const batch = writeBatch(db)
      let updates = 0
      snapshot.docs.forEach((entry) => {
        if (entry.data().archivedAt) return
        batch.update(entry.ref, {
          archivedAt: serverTimestamp(),
          archivedBy: actor.uid,
          updatedBy: actor.uid,
          updatedAt: serverTimestamp(),
        })
        updates += 1
      })
      if (updates) await batch.commit()
      archivedCount += updates
      cursor = snapshot.docs[snapshot.docs.length - 1]
      if (snapshot.size < permanentChatDeletePageSize) break
    }

    while (true) {
      const snapshot = await getDocs(query(conversationsRef, limit(permanentChatDeletePageSize)))
      if (snapshot.empty) break

      for (const conversation of snapshot.docs) {
        deletedMessages += await deleteChatDocuments(
          collection(db, 'conversations', conversation.id, 'messages'),
        )
        deletedNotifications += await deleteChatDocuments(query(
          collection(db, 'notifications'),
          where('metadata.conversationId', '==', conversation.id),
        ))
      }

      const batch = writeBatch(db)
      snapshot.docs.forEach((entry) => batch.delete(entry.ref))
      await batch.commit()
      deletedConversations += snapshot.size
    }
  } catch (error) {
    throw new Error(
      `Permanent chat deletion stopped after removing ${deletedConversations} conversations, `
      + `${deletedMessages} messages, and ${deletedNotifications} notifications. `
      + `Some chats may already be archived or deleted; run the action again to finish. `
      + `${error.message || error}`,
    )
  }

  return { archivedCount, deletedConversations, deletedMessages, deletedNotifications }
}

export async function createTask(data, actor) {
  const taskRef = doc(collection(db, 'tasks'))
  const batch = writeBatch(db)
  batch.set(taskRef, {
    ...data,
    createdBy: actor.uid,
    updatedBy: actor.uid,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  })
  await batch.commit()
}

export async function updateTaskStatus(task, status, actor) {
  const taskRef = doc(db, 'tasks', task.id)
  const batch = writeBatch(db)
  batch.update(taskRef, { status, updatedBy: actor.uid, updatedAt: serverTimestamp() })
  await batch.commit()
}

export async function createConversation(recipient, initialMessage, actor) {
  const conversationsSnapshot = await getDocs(query(
    collection(db, 'conversations'),
    where('participants', 'array-contains', actor.uid),
  ))
  const existingConversation = conversationsSnapshot.docs
    .map((entry) => ({ id: entry.id, ...entry.data() }))
    .filter((conversation) => !conversation.archivedAt
      && conversation.participants?.length === 2
      && conversation.participants.includes(recipient.id))
    .sort((a, b) => {
      const time = (value) => value?.toMillis ? value.toMillis() : 0
      return time(b.updatedAt || b.createdAt) - time(a.updatedAt || a.createdAt)
    })[0]

  if (existingConversation) {
    await sendConversationMessage(existingConversation.id, initialMessage, actor)
    return existingConversation.id
  }

  const conversationRef = doc(collection(db, 'conversations'))
  await setDoc(conversationRef, {
    participants: [actor.uid, recipient.id],
    participantNames: { [actor.uid]: actor.name, [recipient.id]: recipient.name || recipient.email },
    lastMessage: initialMessage,
    createdBy: actor.uid,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  })
  await sendConversationMessage(conversationRef.id, initialMessage, actor)
  return conversationRef.id
}

export async function sendConversationMessage(conversationId, text, actor) {
  const conversationRef = doc(db, 'conversations', conversationId)
  const conversationSnapshot = await getDoc(conversationRef)
  if (!conversationSnapshot.exists()) throw new Error('This conversation is no longer available.')
  const recipientUid = conversationSnapshot.data().participants.find((uid) => uid !== actor.uid)
  if (!recipientUid) throw new Error('This conversation has no other participant.')
  const messageRef = doc(collection(db, 'conversations', conversationId, 'messages'))
  const notificationRef = doc(db, 'notifications', `${conversationId}_${messageRef.id}_${recipientUid}`)
  const batch = writeBatch(db)
  batch.set(messageRef, {
    senderId: actor.uid,
    text,
    createdAt: serverTimestamp(),
  })
  batch.update(conversationRef, { lastMessage: text, updatedAt: serverTimestamp() })
  batch.set(notificationRef, {
    userId: recipientUid,
    title: 'New internal message',
    message: 'A colleague sent you a message.',
    metadata: { conversationId, messageId: messageRef.id },
    read: false,
    createdAt: serverTimestamp(),
  })
  await batch.commit()
}

export async function deleteConversationMessage(conversationId, message, actor) {
  const conversationRef = doc(db, 'conversations', conversationId)
  const messageRef = doc(db, 'conversations', conversationId, 'messages', message.id)
  await runTransaction(db, async (transaction) => {
    const [messageSnapshot, conversationSnapshot] = await Promise.all([
      transaction.get(messageRef),
      transaction.get(conversationRef),
    ])
    if (!messageSnapshot.exists() || !conversationSnapshot.exists()) {
      throw new Error('This message is no longer available.')
    }

    const currentMessage = messageSnapshot.data()
    if (currentMessage.deletedAt) throw new Error('This message has already been deleted.')
    if (currentMessage.senderId !== actor.uid && actor.role !== 'admin') {
      throw new Error('You cannot delete this message.')
    }

    transaction.update(messageRef, {
      text: '',
      deletedAt: serverTimestamp(),
      deletedBy: actor.uid,
    })
    if (conversationSnapshot.data().lastMessage === currentMessage.text) {
      transaction.update(conversationRef, {
        lastMessage: 'Message deleted',
        updatedAt: serverTimestamp(),
      })
    }
  })
}

export async function markNotificationRead(notification) {
  await updateDoc(doc(db, 'notifications', notification.id), { read: true })
}

export async function markPresence(uid) {
  await setDoc(doc(db, 'presence', uid), { lastSeenAt: serverTimestamp() })
}

export function subscribeToMessages(conversationId, onData, onError) {
  return onSnapshot(
    query(collection(db, 'conversations', conversationId, 'messages')),
    (snapshot) => onData(snapshot.docs.map((entry) => ({ id: entry.id, ...entry.data() }))),
    onError,
  )
}

export async function saveOrganizationSettings(settings, actor) {
  await setDoc(doc(db, 'settings', 'organization'), {
    ...settings,
    updatedBy: actor.uid,
    updatedAt: serverTimestamp(),
  }, { merge: true })
}

export async function recordReportExport(reportName, rowCount, actor) {
  await addDoc(collection(db, 'exportHistory'), {
    reportName,
    rowCount,
    createdBy: actor.uid,
    createdAt: serverTimestamp(),
  })
}

export function subscribeToOrganizationSettings(onData, onError) {
  return onSnapshot(doc(db, 'settings', 'organization'), (snapshot) => {
    onData(snapshot.exists() ? snapshot.data() : {})
  }, onError)
}

export async function listReportData(name, actor) {
  if (actor.role !== 'admin') throw new Error('Only administrators can export reports.')
  const snapshot = await getDocs(query(collection(db, name), limit(5000)))
  return snapshot.docs
    .map((entry) => ({ id: entry.id, ...entry.data() }))
    .filter((entry) => !entry.archivedAt)
}

export function downloadCsv(rows, fileName) {
  const csv = serializeCsv(rows)
  const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }))
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = fileName
  anchor.click()
  window.setTimeout(() => URL.revokeObjectURL(url), 1000)
}

export function dateLabel(value) {
  if (!value) return '—'
  const date = value.toDate ? value.toDate() : new Date(value)
  return Number.isNaN(date.getTime()) ? '—' : new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' }).format(date)
}
