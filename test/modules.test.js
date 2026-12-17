#!/usr/bin/env node

/**
 * Unit tests for the generic module runtime (src/handlers/modules.js).
 *
 * Uses a FAKE module (no address book, no holepunch) to prove the runtime is
 * truly module-agnostic: config-based construction, callModule dispatch,
 * Buffer->hex normalization, event forwarding, and lifecycle.
 *
 * Run with: node --test test/modules.test.js
 */

require('./setup.js')

const { test, describe } = require('node:test')
const assert = require('node:assert')
const { EventEmitter } = require('events')

const { createModuleRuntime } = require('../src/handlers/modules')

// A minimal, dependency-free fake module that satisfies the contract. It owns
// no storage; the runtime knows nothing about corestore.
class FakeModule extends EventEmitter {
  constructor (ctx) {
    super()
    this.ctx = ctx
    this.items = []
    this.closed = false
    this.suspended = false
  }

  addItem (input) {
    const item = { id: String(this.items.length + 1), ...input }
    this.items.push(item)
    this.emit('update') // contract event
    return item
  }

  listItems () { return this.items.slice() }

  // Returns a Uint8Array to exercise Buffer->hex normalization.
  getKey () { return new Uint8Array([0xde, 0xad, 0xbe, 0xef]) }

  async close () { this.closed = true }
  async suspend () { this.suspended = true }
  async resume () { this.suspended = false }
}

function makeManagers () {
  return {
    fake: {
      events: ['update'],
      createModule: (ctx) => new FakeModule(ctx)
    }
  }
}

function makeRuntime (overrides = {}) {
  const events = []
  const rpc = { moduleEvent: (payload) => events.push(payload) }
  const context = {
    moduleManagers: makeManagers(),
    capabilities: {},
    ...overrides
  }
  return { rt: createModuleRuntime(rpc, context), events, context }
}

const SEED = Buffer.alloc(64, 0xab)

describe('module runtime (generic)', () => {
  test('construct builds the module and passes the context object', async () => {
    const { rt, context } = makeRuntime()
    await rt.construct('fake', { foo: 1 }, SEED)
    assert.ok(context.moduleInstances.has('fake'), 'instance tracked on context')
    const entry = context.moduleInstances.get('fake')
    assert.ok(entry.instance instanceof FakeModule)
    assert.deepStrictEqual(entry.instance.ctx.config, { foo: 1 }, 'config forwarded to factory')
    assert.strictEqual(entry.instance.ctx.key, null, 'no key for a module that declares no key salt')
    assert.strictEqual('seed' in entry.instance.ctx, false, 'the seed is not passed to the factory')
    assert.strictEqual(entry.instance.ctx.store, undefined, 'runtime does not build/pass a store')
  })

  describe('module key', () => {
    const KEY_SALT = 'wdk-addressbook-v1'
    // HMAC-SHA256 with KEY_SALT as the key and SEED as the message.
    const EXPECTED_KEY = '0ce264ab6f87613974139fc2d7ea0406c56ec14327e10e8736699b3842a67407'
    const ZEROED_KEY = '00'.repeat(32)

    function makeKeyedRuntime (createModule, keySalt = KEY_SALT) {
      return makeRuntime({ moduleManagers: { keyed: { keySalt, createModule } } })
    }

    test('should pass the key derived from the seed to a module that declares a key salt', async () => {
      let received
      const { rt } = makeKeyedRuntime((ctx) => { received = { key: ctx.key.toString('hex'), hasSeed: 'seed' in ctx }; return {} })

      await rt.construct('keyed', {}, SEED)

      assert.deepStrictEqual(received, { key: EXPECTED_KEY, hasSeed: false })
    })

    test('should pass a different key for a different key salt', async () => {
      const EXPECTED_OTHER_KEY = '175a04a61db1bdd16bf881b5bd441e5cde796a204fb93598ac4b964623ee6bf4'
      let received
      const { rt } = makeKeyedRuntime((ctx) => { received = ctx.key.toString('hex'); return {} }, 'other-module-v1')

      await rt.construct('keyed', {}, SEED)

      assert.strictEqual(received, EXPECTED_OTHER_KEY)
    })

    test('should pass no key when there is no seed', async () => {
      let received
      const { rt } = makeKeyedRuntime((ctx) => { received = ctx.key; return {} })

      await rt.construct('keyed', {}, null)

      assert.strictEqual(received, null)
    })

    test('should zero the key when the factory returns', async () => {
      let key
      const { rt } = makeKeyedRuntime((ctx) => { key = ctx.key; return {} })

      await rt.construct('keyed', {}, SEED)

      assert.strictEqual(key.toString('hex'), ZEROED_KEY)
    })

    test('should keep the key until the promise of an async factory settles, then zero it', async () => {
      let key, keyAfterAwait
      const { rt } = makeKeyedRuntime(async (ctx) => {
        key = ctx.key
        await new Promise((resolve) => setImmediate(resolve))
        keyAfterAwait = ctx.key.toString('hex')
        return {}
      })

      await rt.construct('keyed', {}, SEED)

      assert.strictEqual(keyAfterAwait, EXPECTED_KEY)
      assert.strictEqual(key.toString('hex'), ZEROED_KEY)
    })

    test('should zero the key when the factory throws', () => {
      let key
      const { rt } = makeKeyedRuntime((ctx) => { key = ctx.key; throw new Error('construction failed') })

      assert.throws(() => rt.construct('keyed', {}, SEED), /construction failed/)

      assert.strictEqual(key.toString('hex'), ZEROED_KEY)
    })

    test('should zero the key when the promise of the factory rejects', async () => {
      let key
      const { rt } = makeKeyedRuntime(async (ctx) => { key = ctx.key; throw new Error('construction failed') })

      await assert.rejects(() => rt.construct('keyed', {}, SEED), /construction failed/)

      assert.strictEqual(key.toString('hex'), ZEROED_KEY)
    })

    test('should not change the seed', async () => {
      const seed = Buffer.from(SEED)
      const { rt } = makeKeyedRuntime(() => ({}))

      await rt.construct('keyed', {}, seed)

      assert.deepStrictEqual(seed, SEED)
    })
  })

  test('callModule dispatches CRUD and normalizes Buffer returns to hex', async () => {
    const { rt } = makeRuntime()
    await rt.construct('fake', {}, SEED)

    const added = JSON.parse((await rt.callModule({ module: 'fake', method: 'addItem', args: JSON.stringify([{ name: 'x' }]) })).result)
    assert.strictEqual(added.name, 'x')

    const list = JSON.parse((await rt.callModule({ module: 'fake', method: 'listItems', args: '[]' })).result)
    assert.strictEqual(list.length, 1)

    const key = JSON.parse((await rt.callModule({ module: 'fake', method: 'getKey', args: '[]' })).result)
    assert.strictEqual(key, 'deadbeef', 'Uint8Array return normalized to hex')
  })

  test('events are forwarded host-ward as moduleEvent', async () => {
    const { rt, events } = makeRuntime()
    await rt.construct('fake', {}, SEED)
    await rt.callModule({ module: 'fake', method: 'addItem', args: JSON.stringify([{ name: 'y' }]) })
    const update = events.find((e) => e.event === 'update')
    assert.ok(update, 'an update moduleEvent was emitted')
    assert.strictEqual(update.module, 'fake')
  })

  test('unknown module is rejected', () => {
    const { rt } = makeRuntime()
    assert.throws(() => rt.construct('nope', {}, SEED), /Unknown module/)
  })

  test('seedless modules construct without a seed', async () => {
    // The FakeModule uses no key, so it must construct even when no seed exists.
    const { rt, context } = makeRuntime()
    await rt.construct('fake', {}, null)
    assert.ok(context.moduleInstances.get('fake').instance instanceof FakeModule)
  })

  test('retains the construction error and surfaces it via callModule', async () => {
    const events = []
    const rpc = { moduleEvent: (p) => events.push(p) }
    const context = {
      moduleManagers: {
        boom: { createModule: async () => { throw new Error('construction failed') } }
      },
      capabilities: {}
    }
    const rt = createModuleRuntime(rpc, context)
    await assert.rejects(() => rt.construct('boom', {}, SEED), /construction failed/)

    // Retained (not forgotten) with the error, so callModule can tell "failed to
    // initialize" apart from "never configured".
    assert.strictEqual(context.moduleInstances.has('boom'), true, 'failed entry retained')
    assert.ok(context.moduleInstances.get('boom').error, 'error recorded on the entry')

    const errored = events.find((e) => e.event === 'error')
    assert.ok(errored, 'an error moduleEvent was emitted')
    assert.strictEqual(errored.module, 'boom')
    // No stack: that is for a debug build only.
    assert.deepStrictEqual(JSON.parse(errored.payload), { name: 'Error', message: 'construction failed' })

    // A failed module reports its construction error distinctly...
    await assert.rejects(
      () => rt.callModule({ module: 'boom', method: 'x', args: '[]' }),
      /failed to initialize: construction failed/
    )
    // ...whereas a never-configured module still reports "not initialized".
    await assert.rejects(
      () => rt.callModule({ module: 'ghost', method: 'x', args: '[]' }),
      /Module not initialized/
    )
  })

  test('the construction error event carries a stack in a debug build', async () => {
    const events = []
    const rpc = { moduleEvent: (p) => events.push(p) }
    const context = {
      moduleManagers: {
        boom: { createModule: async () => { throw new Error('construction failed') } }
      },
      capabilities: {},
      debug: true
    }
    const rt = createModuleRuntime(rpc, context)

    await assert.rejects(() => rt.construct('boom', {}, SEED), /construction failed/)

    const payload = JSON.parse(events.find((e) => e.event === 'error').payload)
    assert.deepStrictEqual(Object.keys(payload), ['name', 'message', 'stack'])
    assert.ok(payload.stack.startsWith('Error: construction failed\n'))
  })

  test('callModule awaits an async (pending) construction', async () => {
    const rpc = { moduleEvent: () => {} }
    let resolveCtor
    const context = {
      moduleManagers: {
        slow: {
          createModule: () => new Promise((resolve) => { resolveCtor = () => resolve({ ping: () => 'pong' }) })
        }
      },
      capabilities: {}
    }
    const rt = createModuleRuntime(rpc, context)
    rt.construct('slow', {}, SEED) // pending — not awaited
    const callPromise = rt.callModule({ module: 'slow', method: 'ping', args: '[]' })
    resolveCtor()
    const res = JSON.parse((await callPromise).result)
    assert.strictEqual(res, 'pong', 'callModule waited for construction to finish')
  })

  test('suspendAll / resumeAll drive each module\'s suspend()/resume()', async () => {
    const { rt, context } = makeRuntime()
    await rt.construct('fake', {}, SEED)
    const instance = context.moduleInstances.get('fake').instance
    await rt.suspendAll()
    assert.strictEqual(instance.suspended, true, 'suspend() called')
    await rt.resumeAll()
    assert.strictEqual(instance.suspended, false, 'resume() called')
  })

  test('constructFromConfig builds every configured module; closeAll tears them down', async () => {
    const { rt, context } = makeRuntime()
    rt.constructFromConfig({ fake: { foo: 2 } }, SEED)
    await context.moduleInstances.get('fake').ready
    const instance = context.moduleInstances.get('fake').instance
    assert.ok(instance instanceof FakeModule)
    assert.deepStrictEqual(instance.ctx.config, { foo: 2 })

    await rt.closeAll()
    assert.strictEqual(context.moduleInstances.size, 0, 'all instances cleared')
    assert.strictEqual(instance.closed, true, 'instance.close() called')
  })

  describe('allowedModuleMethods', () => {
    test('callModule allows any method when allowedModuleMethods is unset (default backward-compatible)', async () => {
      const { rt } = makeRuntime()
      await rt.construct('fake', {}, SEED)

      const list = JSON.parse((await rt.callModule({ module: 'fake', method: 'listItems', args: '[]' })).result)
      assert.deepStrictEqual(list, [])
    })

    test('callModule rejects a method not in allowedModuleMethods for a restricted module', async () => {
      const { rt } = makeRuntime({ allowedModuleMethods: { fake: { methods: ['listItems'] } } })
      await rt.construct('fake', {}, SEED)

      await assert.rejects(
        () => rt.callModule({ module: 'fake', method: 'addItem', args: JSON.stringify([{ name: 'x' }]) }),
        /not allowed/
      )
    })

    test('callModule allows a method listed in allowedModuleMethods', async () => {
      const { rt } = makeRuntime({ allowedModuleMethods: { fake: { methods: ['listItems'] } } })
      await rt.construct('fake', {}, SEED)

      const list = JSON.parse((await rt.callModule({ module: 'fake', method: 'listItems', args: '[]' })).result)
      assert.deepStrictEqual(list, [])
    })

    test('callModule fails closed when an allowedModuleMethods entry is malformed (not an array)', async () => {
      // A bare string instead of an array must not fall through to
      // String.prototype.includes, which does a substring match — e.g.
      // 'listItems'.includes('Items') is true.
      const { rt } = makeRuntime({ allowedModuleMethods: { fake: { methods: 'listItems' } } })
      await rt.construct('fake', {}, SEED)

      await assert.rejects(
        () => rt.callModule({ module: 'fake', method: 'Items', args: '[]' }),
        /not allowed/
      )
    })

    test('callModule leaves a module unrestricted when allowedModuleMethods is set but omits that module', async () => {
      const { rt } = makeRuntime({ allowedModuleMethods: { other: { methods: ['someMethod'] } } })
      await rt.construct('fake', {}, SEED)

      const list = JSON.parse((await rt.callModule({ module: 'fake', method: 'listItems', args: '[]' })).result)
      assert.deepStrictEqual(list, [])
    })

    test('callModule rejects with a distinct METHOD_NOT_ALLOWED code (not the generic "not found" one)', async () => {
      const { rt } = makeRuntime({ allowedModuleMethods: { fake: { methods: ['listItems'] } } })
      await rt.construct('fake', {}, SEED)

      await assert.rejects(
        () => rt.callModule({ module: 'fake', method: 'addItem', args: '[]' }),
        (error) => {
          assert.strictEqual(error.code, 'METHOD_NOT_ALLOWED')
          return true
        }
      )
    })

    test('checking allowedModuleMethods does not construct or await the module instance', async () => {
      // A denied call should never touch module construction — same rationale
      // as callWdkMethod's early allowlist gate.
      const rpc = { moduleEvent: () => {} }
      let constructed = false
      const context = {
        moduleManagers: {
          fake: {
            createModule: () => { constructed = true; return new FakeModule({}) }
          }
        },
        capabilities: {},
        allowedModuleMethods: { fake: { methods: ['listItems'] } }
      }
      const rt = createModuleRuntime(rpc, context)

      await assert.rejects(
        () => rt.callModule({ module: 'fake', method: 'addItem', args: '[]' }),
        /not allowed/
      )
      assert.strictEqual(constructed, false, 'module was never constructed for a denied call')
    })
  })
})
