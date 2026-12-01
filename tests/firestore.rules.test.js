import assert from 'node:assert/strict'
import { after, before, beforeEach, test } from 'node:test'
import { readFile } from 'node:fs/promises'
import { doc, getDoc, setDoc, updateDoc, deleteDoc, collection, query, where, getDocs, serverTimestamp, writeBatch } from 'firebase/firestore'
import { assertFails, assertSucceeds, initializeTestEnvironment } from '@firebase/rules-unit-testing'

const projectId = 'trx-flow-rules-test'
let environment

before(async () => {
  const rules = await readFile(new URL('../firestore.rules', import.meta.url), 'utf8')
  environment = await initializeTestEnvironment({
    projectId,
    firestore: { rules },
  })
})

beforeEach(async () => {
  await environment.clearFirestore()
  await environment.withSecurityRulesDisabled(async (context) => {
    const database = context.firestore()
    await setDoc(doc(database, 'users/admin-1'), {
      name: 'Admin User', email: 'admin@example.test', role: 'admin', status: 'active',
    })
    await setDoc(doc(database, 'users/employee-1'), {
      name: 'Employee User', email: 'employee@example.test', role: 'employee', status: 'active',
    })
    await setDoc(doc(database, 'users/employee-2'), {
      name: 'Other Employee', email: 'other@example.test', role: 'employee', status: 'active',
    })
    await setDoc(doc(database, 'accounts/assigned'), {
      name: 'Assigned account', assignedEmployees: ['employee-1'], status: 'Active',
    })
    await setDoc(doc(database, 'accounts/private'), {
      name: 'Private account', assignedEmployees: ['employee-2'], status: 'Active',
    })
    await setDoc(doc(database, 'accounts/archived'), {
      name: 'Archived account', assignedEmployees: ['employee-1'], status: 'Archived',
    })
    await setDoc(doc(database, 'accounts/legacy-assigned'), {
      name: 'Legacy assigned account', assignedEmployees: ['employee-1'],
    })
    await setDoc(doc(database, 'paymentRecords/pending'), {
      createdBy: 'employee-1', amount: 25, currency: 'USD', accountId: 'assigned', status: 'Pending Review',
    })
    await setDoc(doc(database, 'paymentRecords/admin-own'), {
      createdBy: 'admin-1', amount: 25, currency: 'USD', accountId: 'assigned', status: 'Pending Review',
    })
    await setDoc(doc(database, 'paymentRecords/approved'), {
      createdBy: 'employee-1', amount: 25, currency: 'USD', accountId: 'assigned', status: 'Approved',
    })
    await setDoc(doc(database, 'paymentRecords/correction'), {
      createdBy: 'employee-1', amount: 25, currency: 'USD', accountId: 'assigned', status: 'Correction Requested',
    })
    await setDoc(doc(database, 'tasks/employee-task'), {
      title: 'Assigned task', assignedTo: 'employee-1', status: 'To Do',
    })
  })
})

after(async () => {
  await environment?.cleanup()
})

test('employees can read their own profile and assigned accounts only', async () => {
  const database = environment.authenticatedContext('employee-1').firestore()
  await assertSucceeds(getDoc(doc(database, 'users/employee-1')))
  await assertFails(getDoc(doc(database, 'users/employee-2')))
  await assertSucceeds(getDoc(doc(database, 'accounts/assigned')))
  await assertSucceeds(getDoc(doc(database, 'accounts/legacy-assigned')))
  await assertFails(getDoc(doc(database, 'accounts/private')))
  await assertFails(getDoc(doc(database, 'accounts/archived')))
})

test('employees cannot create users or approve payment records', async () => {
  const database = environment.authenticatedContext('employee-1').firestore()
  await assertFails(setDoc(doc(database, 'users/new-user'), {
    role: 'admin', status: 'active',
  }))
  await assertFails(updateDoc(doc(database, 'paymentRecords/pending'), { status: 'Approved' }))
  await assertFails(updateDoc(doc(database, 'paymentRecords/approved'), { amount: 900 }))
  await assertFails(setDoc(doc(database, 'auditLogs/fake'), {
    actorUid: 'employee-1', action: 'payment.approved', targetId: 'approved',
  }))
})

test('employees can submit a valid payment record but invalid amounts are rejected', async () => {
  const database = environment.authenticatedContext('employee-1').firestore()
  await assertSucceeds(setDoc(doc(database, 'paymentRecords/valid'), {
    createdBy: 'employee-1', amount: 12.5, currency: 'USD', accountId: 'assigned', status: 'Pending Review',
  }))
  await assertFails(setDoc(doc(database, 'paymentRecords/invalid'), {
    createdBy: 'employee-1', amount: -1, currency: 'USD', accountId: 'assigned', status: 'Pending Review',
  }))
})

test('employees can resubmit a requested correction but cannot alter protected fields', async () => {
  const database = environment.authenticatedContext('employee-1').firestore()
  await assertFails(updateDoc(doc(database, 'paymentRecords/pending'), {
    amount: 30,
    status: 'Pending Review',
    updatedBy: 'employee-1',
    history: [{ status: 'Pending Review', actorUid: 'employee-1' }],
  }))
  await assertSucceeds(updateDoc(doc(database, 'paymentRecords/correction'), {
    amount: 30,
    status: 'Pending Review',
    updatedBy: 'employee-1',
    history: [{ status: 'Pending Review', actorUid: 'employee-1' }],
  }))
  await assertFails(updateDoc(doc(database, 'paymentRecords/correction'), {
    status: 'Approved',
  }))
  await assertFails(updateDoc(doc(database, 'paymentRecords/correction'), {
    createdBy: 'employee-2',
  }))
  await assertFails(updateDoc(doc(database, 'paymentRecords/correction'), {
    amount: -1,
    status: 'Pending Review',
    updatedBy: 'employee-1',
    history: [{ status: 'Pending Review', actorUid: 'employee-1' }],
  }))
  await assertFails(updateDoc(doc(database, 'paymentRecords/correction'), {
    currency: 'FAKE',
    status: 'Pending Review',
    updatedBy: 'employee-1',
    history: [{ status: 'Pending Review', actorUid: 'employee-1' }],
  }))
})

test('employees can update their assigned task status but cannot reassign it', async () => {
  const database = environment.authenticatedContext('employee-1').firestore()
  await assertSucceeds(updateDoc(doc(database, 'tasks/employee-task'), { status: 'In Progress', updatedBy: 'employee-1' }))
  await assertFails(updateDoc(doc(database, 'tasks/employee-task'), { assignedTo: 'employee-2' }))
})

test('admin can review pending payments, but approved payment data is immutable', async () => {
  const database = environment.authenticatedContext('admin-1').firestore()
  await assertSucceeds(updateDoc(doc(database, 'paymentRecords/pending'), {
    status: 'Approved',
    reviewedBy: 'admin-1',
    history: [{ status: 'Approved', actorUid: 'admin-1' }],
  }))
  await assertFails(updateDoc(doc(database, 'paymentRecords/admin-own'), {
    status: 'Approved',
    reviewedBy: 'admin-1',
    history: [{ status: 'Approved', actorUid: 'admin-1' }],
  }))
  await assertFails(updateDoc(doc(database, 'paymentRecords/approved'), { amount: 99 }))
})

test('admins can reject a payment or request a correction with an appended review history', async () => {
  await environment.withSecurityRulesDisabled(async (context) => {
    await setDoc(doc(context.firestore(), 'paymentRecords/correction-pending'), {
      createdBy: 'employee-1',
      amount: 25,
      currency: 'USD',
      accountId: 'assigned',
      status: 'Pending Review',
    })
  })
  const database = environment.authenticatedContext('admin-1').firestore()
  await assertSucceeds(updateDoc(doc(database, 'paymentRecords/pending'), {
    status: 'Rejected',
    reviewNote: 'Reference is incomplete.',
    reviewedBy: 'admin-1',
    updatedAt: serverTimestamp(),
    history: [{ status: 'Rejected', actorUid: 'admin-1' }],
  }))
  await assertSucceeds(updateDoc(doc(database, 'paymentRecords/correction-pending'), {
    status: 'Correction Requested',
    reviewNote: 'Please correct the amount.',
    reviewedBy: 'admin-1',
    updatedAt: serverTimestamp(),
    history: [{ status: 'Correction Requested', actorUid: 'admin-1' }],
  }))
  await assertFails(updateDoc(doc(database, 'paymentRecords/correction-pending'), {
    status: 'Approved',
    reviewedBy: 'admin-1',
    history: [
      { status: 'Correction Requested', actorUid: 'admin-1' },
      { status: 'Approved', actorUid: 'admin-1' },
    ],
  }))
})

test('employees can request amendments only for their own approved records', async () => {
  const database = environment.authenticatedContext('employee-1').firestore()
  await assertSucceeds(setDoc(doc(database, 'amendments/own-request'), {
    originalRecordId: 'approved',
    createdBy: 'employee-1',
    status: 'Pending Review',
    reason: 'Correct the reference number',
    proposedChanges: { referenceNumber: 'NEW-REF' },
  }))
  await assertFails(setDoc(doc(database, 'amendments/other-record'), {
    originalRecordId: 'pending',
    createdBy: 'employee-1',
    status: 'Pending Review',
    reason: 'Try to amend an unapproved record',
    proposedChanges: { amount: 900 },
  }))
})

test('admin can decide amendment requests but cannot change the proposed values', async () => {
  await environment.withSecurityRulesDisabled(async (context) => {
    await setDoc(doc(context.firestore(), 'amendments/request-1'), {
      originalRecordId: 'approved',
      createdBy: 'employee-1',
      status: 'Pending Review',
      reason: 'Correct reference',
      proposedChanges: { referenceNumber: 'NEW-REF' },
    })
  })
  const database = environment.authenticatedContext('admin-1').firestore()
  await assertSucceeds(updateDoc(doc(database, 'amendments/request-1'), {
    status: 'Approved',
    reviewedBy: 'admin-1',
  }))
  await assertFails(updateDoc(doc(database, 'amendments/request-1'), { 'proposedChanges.amount': 100 }))
})

test('employee collection queries are constrained to their own records', async () => {
  const database = environment.authenticatedContext('employee-1').firestore()
  const assignedAccounts = query(
    collection(database, 'accounts'),
    where('assignedEmployees', 'array-contains', 'employee-1'),
    where('status', 'in', ['Active', 'Inactive', 'Review']),
  )
  const unfilteredAssignedAccounts = query(
    collection(database, 'accounts'),
    where('assignedEmployees', 'array-contains', 'employee-1'),
  )
  const allAccounts = collection(database, 'accounts')
  const visibleAccounts = await assertSucceeds(getDocs(assignedAccounts))
  assert.equal(visibleAccounts.size, 1)
  await assertFails(getDocs(unfilteredAssignedAccounts))
  await assertFails(getDocs(allAccounts))
})

test('conversation queries return only conversations the user participates in', async () => {
  await environment.withSecurityRulesDisabled(async (context) => {
    const database = context.firestore()
    await setDoc(doc(database, 'conversations/employee-conversation'), {
      participants: ['admin-1', 'employee-1'],
      lastMessage: 'Hello',
    })
    await setDoc(doc(database, 'conversations/private-conversation'), {
      participants: ['employee-1', 'employee-2'],
      lastMessage: 'Private',
    })
  })

  const adminDatabase = environment.authenticatedContext('admin-1').firestore()
  await assertSucceeds(getDoc(doc(adminDatabase, 'conversations/employee-conversation')))
  const adminConversations = query(
    collection(adminDatabase, 'conversations'),
    where('participants', 'array-contains', 'admin-1'),
  )
  const conversations = await assertSucceeds(getDocs(adminConversations))
  assert.equal(conversations.size, 1)
  assert.equal(conversations.docs[0].id, 'employee-conversation')

})

test('employees can list only conversations that include them', async () => {
  await environment.withSecurityRulesDisabled(async (context) => {
    const database = context.firestore()
    await setDoc(doc(database, 'conversations/employee-conversation'), {
      participants: ['admin-1', 'employee-1'],
      lastMessage: 'Hello',
    })
    await setDoc(doc(database, 'conversations/private-conversation'), {
      participants: ['employee-1', 'employee-2'],
      lastMessage: 'Private',
    })
  })

  const database = environment.authenticatedContext('employee-1').firestore()
  await assertSucceeds(getDoc(doc(database, 'conversations/employee-conversation')))
  const conversations = query(
    collection(database, 'conversations'),
    where('participants', 'array-contains', 'employee-1'),
  )
  const results = await assertSucceeds(getDocs(conversations))
  assert.equal(results.size, 2)
  await assertFails(getDocs(collection(database, 'conversations')))
})

test('conversation participants can send messages and update the latest message', async () => {
  await environment.withSecurityRulesDisabled(async (context) => {
    const database = context.firestore()
    await setDoc(doc(database, 'conversations/send-test'), {
      participants: ['admin-1', 'employee-1'],
      participantNames: { 'admin-1': 'Admin User', 'employee-1': 'Employee User' },
      lastMessage: 'Hello',
      createdBy: 'admin-1',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    })
  })

  const database = environment.authenticatedContext('employee-1').firestore()
  const batch = writeBatch(database)
  batch.set(doc(database, 'conversations/send-test/messages/message-1'), {
    senderId: 'employee-1',
    text: 'Test reply',
    createdAt: serverTimestamp(),
  })
  batch.update(doc(database, 'conversations/send-test'), {
    lastMessage: 'Test reply',
    updatedAt: serverTimestamp(),
  })
  await assertSucceeds(batch.commit())

  await assertSucceeds(getDoc(doc(database, 'conversations/send-test/messages/message-1')))
  const employeeMessages = await assertSucceeds(getDocs(collection(database, 'conversations/send-test/messages')))
  assert.equal(employeeMessages.size, 1)
})

test('message send can create one recipient notification, and participants can only redact their own messages', async () => {
  await environment.withSecurityRulesDisabled(async (context) => {
    await setDoc(doc(context.firestore(), 'conversations/message-actions'), {
      participants: ['admin-1', 'employee-1'],
      participantNames: { 'admin-1': 'Admin User', 'employee-1': 'Employee User' },
      lastMessage: 'Starting message',
      createdBy: 'admin-1',
    })
  })

  const database = environment.authenticatedContext('employee-1').firestore()
  const batch = writeBatch(database)
  batch.set(doc(database, 'conversations/message-actions/messages/message-1'), {
    senderId: 'employee-1', text: 'Hello', createdAt: serverTimestamp(),
  })
  batch.update(doc(database, 'conversations/message-actions'), {
    lastMessage: 'Hello', updatedAt: serverTimestamp(),
  })
  batch.set(doc(database, 'notifications/message-actions_message-1_admin-1'), {
    userId: 'admin-1',
    title: 'New internal message',
    message: 'A colleague sent you a message.',
    metadata: { conversationId: 'message-actions', messageId: 'message-1' },
    read: false,
    createdAt: serverTimestamp(),
  })
  await assertSucceeds(batch.commit())

  await assertSucceeds(updateDoc(doc(database, 'conversations/message-actions/messages/message-1'), {
    text: '',
    deletedAt: serverTimestamp(),
    deletedBy: 'employee-1',
  }))
  await assertFails(updateDoc(doc(database, 'conversations/message-actions/messages/message-1'), {
    text: 'Edited after deletion',
  }))
  await assertFails(getDoc(doc(database, 'notifications/message-actions_message-1_admin-1')))

  const adminDatabase = environment.authenticatedContext('admin-1').firestore()
  await assertSucceeds(getDoc(doc(adminDatabase, 'notifications/message-actions_message-1_admin-1')))
  await assertSucceeds(updateDoc(doc(adminDatabase, 'notifications/message-actions_message-1_admin-1'), { read: true }))
})

test('users can only update their own online presence', async () => {
  const database = environment.authenticatedContext('employee-1').firestore()
  await assertSucceeds(setDoc(doc(database, 'presence/employee-1'), { lastSeenAt: serverTimestamp() }))
  await assertFails(setDoc(doc(database, 'presence/employee-2'), { lastSeenAt: serverTimestamp() }))
  await assertFails(setDoc(doc(database, 'presence/employee-1'), {
    lastSeenAt: serverTimestamp(), role: 'admin',
  }))
})

test('admins can block and restore employee access but cannot block themselves', async () => {
  const adminDatabase = environment.authenticatedContext('admin-1').firestore()
  await assertSucceeds(updateDoc(doc(adminDatabase, 'users/employee-1'), {
    status: 'disabled', updatedBy: 'admin-1', updatedAt: serverTimestamp(),
  }))
  await assertFails(updateDoc(doc(adminDatabase, 'users/admin-1'), {
    status: 'disabled', updatedBy: 'admin-1', updatedAt: serverTimestamp(),
  }))
  await assertFails(updateDoc(doc(adminDatabase, 'users/employee-1'), {
    role: 'admin', status: 'active', updatedBy: 'admin-1', updatedAt: serverTimestamp(),
  }))

  const employeeDatabase = environment.authenticatedContext('employee-1').firestore()
  await assertSucceeds(getDoc(doc(employeeDatabase, 'users/employee-1')))
  await assertFails(getDoc(doc(employeeDatabase, 'accounts/assigned')))
  await assertFails(updateDoc(doc(employeeDatabase, 'users/employee-1'), {
    status: 'disabled', updatedBy: 'employee-1', updatedAt: serverTimestamp(),
  }))
})

test('only admins can read scheduled backup status and clients cannot write it', async () => {
  await environment.withSecurityRulesDisabled(async (context) => {
    await setDoc(doc(context.firestore(), 'backupRuns/2026-12-01'), {
      status: 'started',
      createdAt: serverTimestamp(),
    })
  })

  const adminDatabase = environment.authenticatedContext('admin-1').firestore()
  const employeeDatabase = environment.authenticatedContext('employee-1').firestore()
  await assertSucceeds(getDoc(doc(adminDatabase, 'backupRuns/2026-12-01')))
  await assertFails(getDoc(doc(employeeDatabase, 'backupRuns/2026-12-01')))
  await assertFails(setDoc(doc(adminDatabase, 'backupRuns/client-write'), { status: 'started' }))
})

test('admins can archive and restore payment records without deleting their history', async () => {
  const adminDatabase = environment.authenticatedContext('admin-1').firestore()
  await assertSucceeds(updateDoc(doc(adminDatabase, 'paymentRecords/approved'), {
    archivedAt: serverTimestamp(),
    archivedBy: 'admin-1',
    resetBatchId: 'reset-batch-1',
    updatedBy: 'admin-1',
    updatedAt: serverTimestamp(),
  }))
  await assertSucceeds(updateDoc(doc(adminDatabase, 'paymentRecords/approved'), {
    archivedAt: null,
    archivedBy: null,
    resetBatchId: null,
    updatedBy: 'admin-1',
    updatedAt: serverTimestamp(),
  }))
  await assertFails(deleteDoc(doc(adminDatabase, 'paymentRecords/approved')))

  const employeeDatabase = environment.authenticatedContext('employee-1').firestore()
  await assertFails(updateDoc(doc(employeeDatabase, 'paymentRecords/approved'), {
    archivedAt: serverTimestamp(),
    archivedBy: 'employee-1',
    updatedBy: 'employee-1',
    updatedAt: serverTimestamp(),
  }))
})

test('admins can archive amendment records but cannot permanently delete them', async () => {
  await environment.withSecurityRulesDisabled(async (context) => {
    await setDoc(doc(context.firestore(), 'amendments/archive-test'), {
      originalRecordId: 'approved',
      createdBy: 'employee-1',
      status: 'Rejected',
      reason: 'Archived test amendment',
    })
  })
  const adminDatabase = environment.authenticatedContext('admin-1').firestore()
  await assertSucceeds(updateDoc(doc(adminDatabase, 'amendments/archive-test'), {
    archivedAt: serverTimestamp(),
    archivedBy: 'admin-1',
    resetBatchId: 'reset-batch-1',
    updatedBy: 'admin-1',
    updatedAt: serverTimestamp(),
  }))
  await assertSucceeds(updateDoc(doc(adminDatabase, 'amendments/archive-test'), {
    archivedAt: null,
    archivedBy: null,
    resetBatchId: null,
    updatedBy: 'admin-1',
    updatedAt: serverTimestamp(),
  }))
  await assertFails(deleteDoc(doc(adminDatabase, 'amendments/archive-test')))
})

test('admins can archive chats and chat notifications and restore them', async () => {
  await environment.withSecurityRulesDisabled(async (context) => {
    const database = context.firestore()
    await setDoc(doc(database, 'conversations/reset-test'), {
      participants: ['admin-1', 'employee-1'],
      lastMessage: 'Keep this history',
    })
    await setDoc(doc(database, 'conversations/reset-test/messages/message-1'), {
      senderId: 'admin-1',
      text: 'Keep this message',
      createdAt: serverTimestamp(),
    })
    await setDoc(doc(database, 'notifications/reset-chat-notice'), {
      userId: 'employee-1',
      title: 'New internal message',
      message: 'A colleague sent you a message.',
      metadata: { conversationId: 'reset-test', messageId: 'message-1' },
      read: false,
      createdAt: serverTimestamp(),
    })
    await setDoc(doc(database, 'tasks/reset-task'), {
      title: 'Archived task',
      assignedTo: 'employee-1',
      status: 'To Do',
    })
    await setDoc(doc(database, 'reports/reset-report'), { name: 'Archived report' })
    await setDoc(doc(database, 'exportHistory/reset-export'), {
      reportName: 'paymentRecords',
      createdBy: 'admin-1',
    })
  })

  const adminDatabase = environment.authenticatedContext('admin-1').firestore()
  await assertSucceeds(updateDoc(doc(adminDatabase, 'conversations/reset-test'), {
    archivedAt: serverTimestamp(),
    archivedBy: 'admin-1',
    resetBatchId: 'reset-batch-1',
    updatedBy: 'admin-1',
    updatedAt: serverTimestamp(),
  }))
  for (const path of ['tasks/reset-task', 'reports/reset-report', 'exportHistory/reset-export']) {
    await assertSucceeds(updateDoc(doc(adminDatabase, path), {
      archivedAt: serverTimestamp(),
      archivedBy: 'admin-1',
      resetBatchId: 'reset-batch-1',
      updatedBy: 'admin-1',
      updatedAt: serverTimestamp(),
    }))
  }
  await assertSucceeds(updateDoc(doc(adminDatabase, 'notifications/reset-chat-notice'), {
    archivedAt: serverTimestamp(),
    archivedBy: 'admin-1',
    resetBatchId: 'reset-batch-1',
    updatedBy: 'admin-1',
    updatedAt: serverTimestamp(),
  }))

  const employeeDatabase = environment.authenticatedContext('employee-1').firestore()
  await assertFails(getDoc(doc(employeeDatabase, 'conversations/reset-test/messages/message-1')))
  await assertFails(updateDoc(doc(employeeDatabase, 'conversations/reset-test'), {
    archivedAt: serverTimestamp(),
    archivedBy: 'employee-1',
    resetBatchId: 'reset-batch-1',
    updatedBy: 'employee-1',
    updatedAt: serverTimestamp(),
  }))
  await assertFails(updateDoc(doc(employeeDatabase, 'tasks/reset-task'), {
    archivedAt: serverTimestamp(),
    archivedBy: 'employee-1',
    resetBatchId: 'reset-batch-1',
    updatedBy: 'employee-1',
    updatedAt: serverTimestamp(),
  }))

  await assertSucceeds(updateDoc(doc(adminDatabase, 'conversations/reset-test'), {
    archivedAt: null,
    archivedBy: null,
    resetBatchId: null,
    updatedBy: 'admin-1',
    updatedAt: serverTimestamp(),
  }))
  for (const path of ['tasks/reset-task', 'reports/reset-report', 'exportHistory/reset-export']) {
    await assertSucceeds(updateDoc(doc(adminDatabase, path), {
      archivedAt: null,
      archivedBy: null,
      resetBatchId: null,
      updatedBy: 'admin-1',
      updatedAt: serverTimestamp(),
    }))
  }
  await assertSucceeds(updateDoc(doc(adminDatabase, 'notifications/reset-chat-notice'), {
    archivedAt: null,
    archivedBy: null,
    resetBatchId: null,
    updatedBy: 'admin-1',
    updatedAt: serverTimestamp(),
  }))
  await assertSucceeds(getDoc(doc(employeeDatabase, 'conversations/reset-test/messages/message-1')))
})

test('only admins can permanently delete conversations, messages, and chat notifications', async () => {
  await environment.withSecurityRulesDisabled(async (context) => {
    const database = context.firestore()
    await setDoc(doc(database, 'conversations/delete-test'), {
      participants: ['admin-1', 'employee-1'],
      archivedAt: serverTimestamp(),
    })
    await setDoc(doc(database, 'conversations/delete-test/messages/message-1'), {
      senderId: 'employee-1',
      text: 'Archived chat message',
      createdAt: serverTimestamp(),
    })
    await setDoc(doc(database, 'notifications/delete-chat-notice'), {
      userId: 'employee-1',
      title: 'New internal message',
      message: 'A colleague sent you a message.',
      metadata: { conversationId: 'delete-test', messageId: 'message-1' },
      read: false,
      createdAt: serverTimestamp(),
    })
    await setDoc(doc(database, 'notifications/unrelated-notice'), {
      userId: 'employee-1',
      title: 'Task reminder',
      message: 'A task is due.',
      metadata: { taskId: 'task-1' },
      read: false,
      createdAt: serverTimestamp(),
    })
  })

  const adminDatabase = environment.authenticatedContext('admin-1').firestore()
  const employeeDatabase = environment.authenticatedContext('employee-1').firestore()
  const messagePath = 'conversations/delete-test/messages/message-1'
  const conversationPath = 'conversations/delete-test'
  const chatNotificationPath = 'notifications/delete-chat-notice'
  const unrelatedNotificationPath = 'notifications/unrelated-notice'

  await assertFails(deleteDoc(doc(employeeDatabase, messagePath)))
  await assertFails(deleteDoc(doc(employeeDatabase, conversationPath)))
  await assertFails(deleteDoc(doc(employeeDatabase, chatNotificationPath)))
  await assertSucceeds(getDocs(collection(adminDatabase, 'conversations/delete-test/messages')))
  await assertSucceeds(deleteDoc(doc(adminDatabase, messagePath)))
  await assertSucceeds(deleteDoc(doc(adminDatabase, chatNotificationPath)))
  await assertFails(deleteDoc(doc(adminDatabase, unrelatedNotificationPath)))
  await assertSucceeds(deleteDoc(doc(adminDatabase, conversationPath)))
  await assertSucceeds(getDoc(doc(adminDatabase, unrelatedNotificationPath)))
})
