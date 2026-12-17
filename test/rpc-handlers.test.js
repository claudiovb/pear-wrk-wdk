#!/usr/bin/env node

/**
 * Unit tests for RPC handlers
 *
 * Run with: node --test test/rpc-handlers.test.js
 */

// Load test setup first to mock bare-crypto
require('./setup.js')

const { test, describe, beforeEach, afterEach, mock } = require('node:test')
const assert = require('node:assert')

// Mock dependencies
const mockRpc = {
  handlers: {},
  onWorkletStart: function (handler) { this.handlers.workletStart = handler },
  onPing: function (handler) { this.handlers.ping = handler },
  onGenerateEntropyAndEncrypt: function (handler) { this.handlers.generateEntropyAndEncrypt = handler },
  onGetMnemonicFromEntropy: function (handler) { this.handlers.getMnemonicFromEntropy = handler },
  onGetSeedAndEntropyFromMnemonic: function (handler) { this.handlers.getSeedAndEntropyFromMnemonic = handler },
  onInitializeWDK: function (handler) { this.handlers.initializeWDK = handler },
  onCallMethod: function (handler) { this.handlers.callMethod = handler },
  onRegisterWallet: function (handler) { this.handlers.registerWallet = handler },
  onRegisterProtocol: function (handler) { this.handlers.registerProtocol = handler },
  onDispose: function (handler) { this.handlers.dispose = handler },
  onResetWdkWallets: function (handler) { this.handlers.resetWdkWallets = handler },
  // Generic module subsystem. Always registered: it answers BAD_REQUEST when no modules are bundled.
  onCallModule: function (handler) { this.handlers.callModule = handler },
  moduleEvent: function (payload) { (this.events ||= []).push(payload) }
}

describe('RPC Handlers', () => {
  let registerRpcHandlers
  let context

  beforeEach(() => {
    // Clear handlers
    mockRpc.handlers = {}

    // Import the module (we'll need to mock some dependencies)
    // For now, we'll test the exported functions directly
    const rpcHandlers = require('../src/rpc-handlers')
    registerRpcHandlers = rpcHandlers.registerRpcHandlers

    // Create a mock context
    context = {
      wdk: null,
      WDK: class MockWDK {
        constructor (seed) {
          this.seed = seed
          this.wallets = {}
        }

        registerWallet (network, manager, config) {
          this.wallets[network] = { manager, config }
        }

        async getAccount (network, index) {
          if (!this.wallets[network]) {
            throw new Error(`Network ${network} not registered`)
          }
          return {
            getAddress: async () => ({ address: `0x${network}-${index}` }),
            getBalance: async () => ({ balance: '1000000000000000000' }),
            getSwapProtocol: (protocolName) => ({
              quoteSwap: async () => ({ network, protocolName, price: 1 }),
              swap: async () => ({ network, protocolName, txHash: '0xdeadbeef' })
            })
          }
        }

        dispose () {
          this.wallets = {}
        }
      },
      walletManagers: {
        ethereum: { name: 'EthereumManager' },
        spark: { name: 'SparkManager' }
      },
      requiredNetworks: ['ethereum', 'spark'],
      wdkLoadError: null
    }
  })

  afterEach(() => {
    if (context.wdk) {
      context.wdk.dispose()
      context.wdk = null
    }
  })

  describe('registerRpcHandlers', () => {
    test('should register all RPC handlers', () => {
      registerRpcHandlers(mockRpc, context)

      assert.ok(mockRpc.handlers.workletStart, 'workletStart handler should be registered')
      assert.ok(mockRpc.handlers.generateEntropyAndEncrypt, 'generateEntropyAndEncrypt handler should be registered')
      assert.ok(mockRpc.handlers.getMnemonicFromEntropy, 'getMnemonicFromEntropy handler should be registered')
      assert.ok(mockRpc.handlers.getSeedAndEntropyFromMnemonic, 'getSeedAndEntropyFromMnemonic handler should be registered')
      assert.ok(mockRpc.handlers.initializeWDK, 'initializeWDK handler should be registered')
      assert.ok(mockRpc.handlers.callMethod, 'callMethod handler should be registered')
      assert.ok(mockRpc.handlers.dispose, 'dispose handler should be registered')
    })
  })

  describe('missing request', () => {
    // A host that sends a command with no payload reaches the handler with null.
    const cases = [
      ['generateEntropyAndEncrypt', 'Request must be an object'],
      ['getMnemonicFromEntropy', 'Request must be an object'],
      ['getSeedAndEntropyFromMnemonic', 'Request must be an object'],
      ['initializeWDK', 'Init must be an object'],
      ['resetWdkWallets', 'Worklet config must be an object'],
      ['callMethod', 'Payload must be an object'],
      ['registerWallet', 'RegisterWalletRequest must be an object'],
      ['registerProtocol', 'RegisterProtocolRequest must be an object']
    ]

    for (const [handler, message] of cases) {
      test(`${handler} should reject with BAD_REQUEST`, async () => {
        registerRpcHandlers(mockRpc, context)

        await assert.rejects(mockRpc.handlers[handler](null), (error) => {
          assert.strictEqual(error.code, 'BAD_REQUEST')
          assert.deepStrictEqual(JSON.parse(error.message), { code: 'BAD_REQUEST', name: 'Error', message })
          return true
        })
      })
    }
  })

  describe('workletStart', () => {
    test('should return started status', async () => {
      registerRpcHandlers(mockRpc, context)
      const result = await mockRpc.handlers.workletStart({})
      assert.strictEqual(result.status, 'started')
    })
  })

  describe('ping', () => {
    test('should return an empty object', async () => {
      registerRpcHandlers(mockRpc, context)

      const result = await mockRpc.handlers.ping(null)

      assert.deepStrictEqual(result, {})
    })
  })

  describe('generateEntropyAndEncrypt', () => {
    test('should generate entropy and encrypt for 12 words', async () => {
      registerRpcHandlers(mockRpc, context)
      const result = await mockRpc.handlers.generateEntropyAndEncrypt({ wordCount: 12 })

      assert.ok(result.encryptionKey, 'encryptionKey should be present')
      assert.ok(result.encryptedSeedBuffer, 'encryptedSeedBuffer should be present')
      assert.ok(result.encryptedEntropyBuffer, 'encryptedEntropyBuffer should be present')
      assert.ok(Buffer.isBuffer(result.encryptionKey))
      assert.ok(Buffer.isBuffer(result.encryptedSeedBuffer))
      assert.ok(Buffer.isBuffer(result.encryptedEntropyBuffer))
    })

    test('should generate entropy and encrypt for 24 words', async () => {
      registerRpcHandlers(mockRpc, context)
      const result = await mockRpc.handlers.generateEntropyAndEncrypt({ wordCount: 24 })

      assert.ok(result.encryptionKey, 'encryptionKey should be present')
      assert.ok(result.encryptedSeedBuffer, 'encryptedSeedBuffer should be present')
      assert.ok(result.encryptedEntropyBuffer, 'encryptedEntropyBuffer should be present')
    })

    test('should reject invalid word count', async () => {
      registerRpcHandlers(mockRpc, context)

      await assert.rejects(
        async () => await mockRpc.handlers.generateEntropyAndEncrypt({ wordCount: 15 }),
        /wordCount must be 12 or 24/
      )
    })

    test('should reject missing word count', async () => {
      registerRpcHandlers(mockRpc, context)

      await assert.rejects(
        async () => await mockRpc.handlers.generateEntropyAndEncrypt({}),
        /wordCount must be 12 or 24/
      )
    })
  })

  describe('getMnemonicFromEntropy', () => {
    test('should decrypt entropy and return mnemonic', async () => {
      registerRpcHandlers(mockRpc, context)

      // First generate entropy
      const generated = await mockRpc.handlers.generateEntropyAndEncrypt({ wordCount: 12 })

      // Then get mnemonic from encrypted entropy
      const result = await mockRpc.handlers.getMnemonicFromEntropy({
        encryptedEntropy: generated.encryptedEntropyBuffer,
        encryptionKey: generated.encryptionKey
      })

      assert.ok(result.mnemonic, 'mnemonic should be present')
      assert.strictEqual(typeof result.mnemonic, 'string')
      const words = result.mnemonic.split(' ')
      assert.strictEqual(words.length, 12, 'mnemonic should have 12 words')
    })

    test('should reject invalid encrypted entropy', async () => {
      registerRpcHandlers(mockRpc, context)

      // Test with invalid base64 (contains invalid characters)
      await assert.rejects(
        async () => await mockRpc.handlers.getMnemonicFromEntropy({
          encryptedEntropy: 'invalid@#$%',
          encryptionKey: 'dGVzdA=='
        }),
        (error) => {
          // Should fail either during validation or decryption
          const errorStr = error.message || String(error)
          return errorStr.includes('encryptedEntropy') ||
                 errorStr.includes('base64') ||
                 errorStr.includes('Invalid') ||
                 errorStr.includes('BAD_REQUEST')
        }
      )
    })

    test('should reject missing encryption key', async () => {
      registerRpcHandlers(mockRpc, context)

      const generated = await mockRpc.handlers.generateEntropyAndEncrypt({ wordCount: 12 })

      await assert.rejects(
        async () => await mockRpc.handlers.getMnemonicFromEntropy({
          encryptedEntropy: generated.encryptedEntropyBuffer
        }),
        /encryptionKey/
      )
    })
  })

  describe('getSeedAndEntropyFromMnemonic', () => {
    test('should convert mnemonic to encrypted seed and entropy', async () => {
      registerRpcHandlers(mockRpc, context)

      const mnemonic = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about'
      const result = await mockRpc.handlers.getSeedAndEntropyFromMnemonic({ mnemonic })

      assert.ok(result.encryptionKey, 'encryptionKey should be present')
      assert.ok(result.encryptedSeedBuffer, 'encryptedSeedBuffer should be present')
      assert.ok(result.encryptedEntropyBuffer, 'encryptedEntropyBuffer should be present')
    })

    test('should reject mnemonic with wrong word count', async () => {
      registerRpcHandlers(mockRpc, context)

      await assert.rejects(
        async () => await mockRpc.handlers.getSeedAndEntropyFromMnemonic({
          mnemonic: 'invalid mnemonic'
        }),
        /mnemonic must contain exactly 12 or 24 words/
      )
    })

    test('should reject mnemonic with a non-BIP39 word, reporting position but never the word text', async () => {
      registerRpcHandlers(mockRpc, context)

      await assert.rejects(
        async () => await mockRpc.handlers.getSeedAndEntropyFromMnemonic({
          mnemonic: 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon notaword'
        }),
        (error) => {
          const message = error.message || String(error)
          return message.includes('position(s): 12') && !message.includes('notaword')
        }
      )
    })

    test('should reject mnemonic with multiple non-BIP39 words, reporting positions but never the word text', async () => {
      registerRpcHandlers(mockRpc, context)

      await assert.rejects(
        async () => await mockRpc.handlers.getSeedAndEntropyFromMnemonic({
          mnemonic: 'abandon typo1 abandon abandon abandon abandon abandon abandon abandon abandon abandon typo2'
        }),
        (error) => {
          const message = error.message || String(error)
          return message.includes('position(s): 2, 12') && !message.includes('typo1') && !message.includes('typo2')
        }
      )
    })

    describe('whitespace between words', () => {
      const { decrypt } = require('../src/utils/crypto')

      const MNEMONIC = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about'
      const SEED = '5eb00bbddcf069084889a8ab9155568165f5c453ccb85e70811aaed6f6da5fc19a5ac40b389cd370d086206dec8aa6c43daea6690f20ad3d8d48b2d2ce9e38e4'

      const VARIANTS = [
        ['double spaces', MNEMONIC.split(' ').join('  ')],
        ['leading and trailing spaces', `  ${MNEMONIC}  `],
        ['tabs and newlines', MNEMONIC.split(' ').join('\t\n')]
      ]

      for (const [name, mnemonic] of VARIANTS) {
        test(`should derive the seed from a mnemonic with ${name}`, async () => {
          registerRpcHandlers(mockRpc, context)

          const result = await mockRpc.handlers.getSeedAndEntropyFromMnemonic({ mnemonic })

          const seed = decrypt(result.encryptedSeedBuffer, result.encryptionKey)
          assert.strictEqual(Buffer.from(seed).toString('hex'), SEED)
        })
      }
    })

    test('should reject missing mnemonic', async () => {
      registerRpcHandlers(mockRpc, context)

      await assert.rejects(
        async () => await mockRpc.handlers.getSeedAndEntropyFromMnemonic({}),
        /mnemonic/
      )
    })
  })

  describe('initializeWDK', () => {
    test('should zero the key and the encrypted seed of the request when the WDK failed to load', async () => {
      context.WDK = undefined
      context.wdkLoadError = new Error("Cannot find module '@tetherto/wdk'")
      registerRpcHandlers(mockRpc, context)
      const encryptionKey = Buffer.alloc(32, 1)
      const encryptedSeed = Buffer.alloc(92, 2)

      const call = mockRpc.handlers.initializeWDK({ encryptionKey, encryptedSeed, config: '{"networks":{}}' })

      await assert.rejects(call, { code: 'WDK_MANAGER_INIT' })
      assert.deepStrictEqual(encryptionKey, Buffer.alloc(32))
      assert.deepStrictEqual(encryptedSeed, Buffer.alloc(92))
    })

    test('should reject with WDK_MANAGER_INIT and keep no instance when the WDK cannot be constructed', async () => {
      context.WDK = class ThrowingWDK {
        constructor () {
          throw new Error('Seed must be 64 bytes')
        }
      }
      registerRpcHandlers(mockRpc, context)
      const mnemonic = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about'
      const seedData = await mockRpc.handlers.getSeedAndEntropyFromMnemonic({ mnemonic })
      const config = JSON.stringify({ networks: { ethereum: { blockchain: 'ethereum', config: { rpcUrl: 'https://eth.example.com' } } } })

      const call = mockRpc.handlers.initializeWDK({ config, encryptionKey: seedData.encryptionKey, encryptedSeed: seedData.encryptedSeedBuffer })

      await assert.rejects(call, (error) => {
        assert.deepStrictEqual(JSON.parse(error.message), { code: 'WDK_MANAGER_INIT', name: 'Error', message: 'Seed must be 64 bytes' })
        return true
      })
      assert.strictEqual(context.wdk, null)
    })

    test('should initialize WDK with valid config', async () => {
      registerRpcHandlers(mockRpc, context)

      // First generate seed and entropy
      const mnemonic = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about'
      const seedData = await mockRpc.handlers.getSeedAndEntropyFromMnemonic({ mnemonic })

      // Initialize WDK
      const config = {
        networks: {
          ethereum: { blockchain: 'ethereum', config: { rpcUrl: 'https://eth.example.com' } },
          spark: { blockchain: 'spark', config: { rpcUrl: 'https://spark.example.com' } }
        }
      }

      const result = await mockRpc.handlers.initializeWDK({
        config: JSON.stringify(config),
        encryptionKey: seedData.encryptionKey,
        encryptedSeed: seedData.encryptedSeedBuffer
      })

      assert.strictEqual(result.status, 'initialized')
      assert.ok(context.wdk, 'WDK should be initialized')
    })

    test('should reject missing network config', async () => {
      registerRpcHandlers(mockRpc, context)

      const mnemonic = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about'
      const seedData = await mockRpc.handlers.getSeedAndEntropyFromMnemonic({ mnemonic })

      const config = {
        networks: {}
      }

      await assert.rejects(
        async () => await mockRpc.handlers.initializeWDK({
          config: JSON.stringify(config),
          encryptionKey: seedData.encryptionKey,
          encryptedSeed: seedData.encryptedSeedBuffer
        }),
        /At least one network configuration must be provided/
      )
    })

    test('should reject invalid config JSON', async () => {
      registerRpcHandlers(mockRpc, context)

      const mnemonic = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about'
      const seedData = await mockRpc.handlers.getSeedAndEntropyFromMnemonic({ mnemonic })

      await assert.rejects(
        async () => await mockRpc.handlers.initializeWDK({
          config: 'invalid json',
          encryptionKey: seedData.encryptionKey,
          encryptedSeed: seedData.encryptedSeedBuffer
        }),
        /config must be valid JSON/
      )
    })

    test('should reject missing encryption key', async () => {
      registerRpcHandlers(mockRpc, context)

      const config = {
        networks: {
          ethereum: { blockchain: 'ethereum', config: { rpcUrl: 'https://eth.example.com' } },
          spark: { blockchain: 'spark', config: { rpcUrl: 'https://spark.example.com' } }
        }
      }

      await assert.rejects(
        async () => await mockRpc.handlers.initializeWDK({
          config: JSON.stringify(config),
          encryptedSeed: 'some-encrypted-seed'
        }),
        /encryptionKey.*must be provided or omitted/
      )
    })

    test('constructs configured modules at init with their key, never the seed, and does NOT retain the seed', async () => {
      // HMAC-SHA256 with the key salt as the key and the seed of the mnemonic below as the message.
      const EXPECTED_ADDRESS_BOOK_KEY = 'fffa66c3dcbaac41ffb5a8b1eadc179e381ac9bb67f1f37ab6c67ee593c07f4a'
      // The worklet zeroes the key when the construction ends, so the factories copy what they got.
      const received = {}
      context.moduleManagers = {
        addressBook: {
          keySalt: 'wdk-addressbook-v1',
          createModule: (ctx) => { received.addressBook = { key: ctx.key.toString('hex'), hasSeed: 'seed' in ctx }; return {} }
        },
        relay: {
          createModule: (ctx) => { received.relay = { key: ctx.key, hasSeed: 'seed' in ctx }; return {} }
        }
      }
      registerRpcHandlers(mockRpc, context)

      const mnemonic = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about'
      const seedData = await mockRpc.handlers.getSeedAndEntropyFromMnemonic({ mnemonic })
      const config = {
        networks: {
          ethereum: { blockchain: 'ethereum', config: { rpcUrl: 'https://eth.example.com' } }
        },
        modules: { addressBook: { namespace: 'tether-wallet' }, relay: {} }
      }

      await mockRpc.handlers.initializeWDK({
        config: JSON.stringify(config),
        encryptionKey: seedData.encryptionKey,
        encryptedSeed: seedData.encryptedSeedBuffer
      })

      assert.deepStrictEqual(received, {
        addressBook: { key: EXPECTED_ADDRESS_BOOK_KEY, hasSeed: false },
        relay: { key: null, hasSeed: false }
      })
      assert.strictEqual(context.seed, undefined, 'raw seed is NOT retained on the context')
    })

    test('does not retain the seed when no modules are configured', async () => {
      registerRpcHandlers(mockRpc, context)
      const mnemonic = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about'
      const seedData = await mockRpc.handlers.getSeedAndEntropyFromMnemonic({ mnemonic })
      const config = {
        networks: {
          ethereum: { blockchain: 'ethereum', config: { rpcUrl: 'https://eth.example.com' } }
        }
      }
      await mockRpc.handlers.initializeWDK({
        config: JSON.stringify(config),
        encryptionKey: seedData.encryptionKey,
        encryptedSeed: seedData.encryptedSeedBuffer
      })
      assert.strictEqual(context.seed, undefined, 'seed is not retained')
    })

    test('re-init closes the previous modules and reconstructs them', async () => {
      const closed = []
      let constructed = 0
      context.moduleManagers = {
        addressBook: {
          createModule: () => { const id = ++constructed; return { id, close: () => { closed.push(id) } } }
        }
      }
      registerRpcHandlers(mockRpc, context)
      const mnemonic = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about'
      const config = {
        networks: { ethereum: { blockchain: 'ethereum', config: { rpcUrl: 'https://eth.example.com' } } },
        modules: { addressBook: {} }
      }

      const seedData1 = await mockRpc.handlers.getSeedAndEntropyFromMnemonic({ mnemonic })
      await mockRpc.handlers.initializeWDK({
        config: JSON.stringify(config),
        encryptionKey: seedData1.encryptionKey,
        encryptedSeed: seedData1.encryptedSeedBuffer
      })
      assert.strictEqual(constructed, 1, 'module constructed on first init')

      const seedData2 = await mockRpc.handlers.getSeedAndEntropyFromMnemonic({ mnemonic })
      await mockRpc.handlers.initializeWDK({
        config: JSON.stringify(config),
        encryptionKey: seedData2.encryptionKey,
        encryptedSeed: seedData2.encryptedSeedBuffer
      })
      assert.deepStrictEqual(closed, [1], 'previous module instance closed on re-init')
      assert.strictEqual(constructed, 2, 'module reconstructed on re-init')
    })
  })

  describe('callMethod', () => {
    test('should ignore serialized legacy transformResult values', async () => {
      context.wdk = {
        async getAccount () {
          return { async getBalance () { return { balance: '123' } } }
        },
        dispose () {}
      }
      registerRpcHandlers(mockRpc, context)

      for (const transformResult of [true, 'legacy', { expression: 'result.balance' }]) {
        const result = await mockRpc.handlers.callMethod({
          methodName: 'getBalance',
          network: 'ethereum',
          accountIndex: 0,
          options: JSON.stringify({ transformResult })
        })
        assert.deepStrictEqual(JSON.parse(result.result), { balance: '123' })
      }
    })

    test('should call WDK method successfully', async () => {
      registerRpcHandlers(mockRpc, context)

      // Initialize WDK first
      const mnemonic = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about'
      const seedData = await mockRpc.handlers.getSeedAndEntropyFromMnemonic({ mnemonic })
      const config = {
        networks: {
          ethereum: { blockchain: 'ethereum', config: { rpcUrl: 'https://eth.example.com' } },
          spark: { blockchain: 'spark', config: { rpcUrl: 'https://spark.example.com' } }
        }
      }
      await mockRpc.handlers.initializeWDK({
        config: JSON.stringify(config),
        encryptionKey: seedData.encryptionKey,
        encryptedSeed: seedData.encryptedSeedBuffer
      })

      // Call a method
      const result = await mockRpc.handlers.callMethod({
        methodName: 'getAddress',
        network: 'ethereum',
        accountIndex: 0
      })

      assert.ok(result.result, 'result should be present')
      const parsed = JSON.parse(result.result)
      assert.ok(parsed.address, 'address should be in result')
    })

    test('should call a swidge protocol method successfully', async () => {
      const swidgeArgs = {
        fromToken: 'USDT',
        toToken: 'USDC',
        fromTokenAmount: '1000000'
      }
      let requestedProtocolName
      let receivedArgs

      context.wdk = {
        async getAccount (network, accountIndex) {
          assert.strictEqual(network, 'ethereum')
          assert.strictEqual(accountIndex, 0)

          return {
            getSwidgeProtocol (protocolName) {
              requestedProtocolName = protocolName

              return {
                async quoteSwidge (...args) {
                  receivedArgs = args
                  return { route: 'lifi' }
                }
              }
            }
          }
        },
        dispose () {}
      }
      registerRpcHandlers(mockRpc, context)

      const result = await mockRpc.handlers.callMethod({
        methodName: 'quoteSwidge',
        network: 'ethereum',
        accountIndex: 0,
        args: JSON.stringify([swidgeArgs]),
        options: JSON.stringify({
          protocolType: 'swidge',
          protocolName: 'LI.FI'
        })
      })

      assert.strictEqual(requestedProtocolName, 'LI.FI')
      assert.deepStrictEqual(receivedArgs, [swidgeArgs])
      assert.deepStrictEqual(JSON.parse(result.result), { route: 'lifi' })
    })

    test('should require a protocol name for swidge calls', async () => {
      context.wdk = {
        async getAccount () {
          return {
            getSwidgeProtocol () {
              throw new Error('getSwidgeProtocol should not be called')
            }
          }
        },
        dispose () {}
      }
      registerRpcHandlers(mockRpc, context)

      await assert.rejects(
        async () => await mockRpc.handlers.callMethod({
          methodName: 'quoteSwidge',
          network: 'ethereum',
          accountIndex: 0,
          options: JSON.stringify({ protocolType: 'swidge' })
        }),
        /Protocol name is required for swidge protocol/
      )
    })

    test('should reject call when WDK not initialized', async () => {
      registerRpcHandlers(mockRpc, context)

      await assert.rejects(
        async () => await mockRpc.handlers.callMethod({
          methodName: 'getAddress',
          network: 'ethereum',
          accountIndex: 0
        }),
        /WDK not initialized/
      )
    })

    test('should reject invalid method name even when options include a legacy defaultValue', async () => {
      registerRpcHandlers(mockRpc, context)

      const mnemonic = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about'
      const seedData = await mockRpc.handlers.getSeedAndEntropyFromMnemonic({ mnemonic })
      const config = {
        networks: {
          ethereum: { blockchain: 'ethereum', config: { rpcUrl: 'https://eth.example.com' } },
          spark: { blockchain: 'spark', config: { rpcUrl: 'https://spark.example.com' } }
        }
      }
      await mockRpc.handlers.initializeWDK({
        config: JSON.stringify(config),
        encryptionKey: seedData.encryptionKey,
        encryptedSeed: seedData.encryptedSeedBuffer
      })

      await assert.rejects(
        async () => await mockRpc.handlers.callMethod({
          methodName: 'nonExistentMethod',
          network: 'ethereum',
          accountIndex: 0,
          options: JSON.stringify({ defaultValue: 'fallback' })
        }),
        /Method.*not found/
      )
    })

    test('should reject invalid account index', async () => {
      registerRpcHandlers(mockRpc, context)

      await assert.rejects(
        async () => await mockRpc.handlers.callMethod({
          methodName: 'getAddress',
          network: 'ethereum',
          accountIndex: -1
        }),
        /accountIndex must be a non-negative integer/
      )
    })

    describe('allowedMethods', () => {
      test('should allow any method when allowedMethods is unset (default backward-compatible)', async () => {
        registerRpcHandlers(mockRpc, context)

        const mnemonic = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about'
        const seedData = await mockRpc.handlers.getSeedAndEntropyFromMnemonic({ mnemonic })
        await mockRpc.handlers.initializeWDK({
          config: JSON.stringify({ networks: { ethereum: { blockchain: 'ethereum', config: { rpcUrl: 'https://eth.example.com' } } } }),
          encryptionKey: seedData.encryptionKey,
          encryptedSeed: seedData.encryptedSeedBuffer
        })

        const result = await mockRpc.handlers.callMethod({
          methodName: 'getBalance',
          network: 'ethereum',
          accountIndex: 0
        })
        assert.ok(result.result)
      })

      test('should reject a method not in allowedMethods for a restricted surface', async () => {
        context.allowedMethods = { ethereum: { methods: ['getAddress'] } }
        registerRpcHandlers(mockRpc, context)

        const mnemonic = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about'
        const seedData = await mockRpc.handlers.getSeedAndEntropyFromMnemonic({ mnemonic })
        await mockRpc.handlers.initializeWDK({
          config: JSON.stringify({ networks: { ethereum: { blockchain: 'ethereum', config: { rpcUrl: 'https://eth.example.com' } } } }),
          encryptionKey: seedData.encryptionKey,
          encryptedSeed: seedData.encryptedSeedBuffer
        })

        await assert.rejects(
          async () => await mockRpc.handlers.callMethod({
            methodName: 'getBalance',
            network: 'ethereum',
            accountIndex: 0
          }),
          /not allowed/
        )
      })

      test('should fail closed when a network methods entry is malformed (not an array)', async () => {
        // A bare string instead of an array must not fall through to
        // String.prototype.includes, which does a substring match — e.g.
        // 'getAddress'.includes('Address') is true, which would otherwise let a
        // crafted methodName slip past a malformed allowlist entry.
        context.allowedMethods = { ethereum: { methods: 'getAddress' } }
        registerRpcHandlers(mockRpc, context)

        const mnemonic = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about'
        const seedData = await mockRpc.handlers.getSeedAndEntropyFromMnemonic({ mnemonic })
        await mockRpc.handlers.initializeWDK({
          config: JSON.stringify({ networks: { ethereum: { blockchain: 'ethereum', config: { rpcUrl: 'https://eth.example.com' } } } }),
          encryptionKey: seedData.encryptionKey,
          encryptedSeed: seedData.encryptedSeedBuffer
        })

        await assert.rejects(
          async () => await mockRpc.handlers.callMethod({
            methodName: 'Address', // substring of the malformed 'getAddress' string
            network: 'ethereum',
            accountIndex: 0
          }),
          /not allowed/
        )
      })

      test('should reject with a distinct METHOD_NOT_ALLOWED code (not the generic "not found" one)', async () => {
        // Lets a developer tell "add this to allowedMethods" apart from "this
        // method doesn't exist" without parsing the message text.
        context.allowedMethods = { ethereum: { methods: ['getAddress'] } }
        registerRpcHandlers(mockRpc, context)

        const mnemonic = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about'
        const seedData = await mockRpc.handlers.getSeedAndEntropyFromMnemonic({ mnemonic })
        await mockRpc.handlers.initializeWDK({
          config: JSON.stringify({ networks: { ethereum: { blockchain: 'ethereum', config: { rpcUrl: 'https://eth.example.com' } } } }),
          encryptionKey: seedData.encryptionKey,
          encryptedSeed: seedData.encryptedSeedBuffer
        })

        await assert.rejects(
          async () => await mockRpc.handlers.callMethod({
            methodName: 'getBalance',
            network: 'ethereum',
            accountIndex: 0
          }),
          (error) => {
            const parsed = JSON.parse(error.message)
            assert.strictEqual(parsed.code, 'METHOD_NOT_ALLOWED')
            return true
          }
        )
      })

      test('should allow a method listed in allowedMethods for a restricted surface', async () => {
        context.allowedMethods = { ethereum: { methods: ['getAddress'] } }
        registerRpcHandlers(mockRpc, context)

        const mnemonic = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about'
        const seedData = await mockRpc.handlers.getSeedAndEntropyFromMnemonic({ mnemonic })
        await mockRpc.handlers.initializeWDK({
          config: JSON.stringify({ networks: { ethereum: { blockchain: 'ethereum', config: { rpcUrl: 'https://eth.example.com' } } } }),
          encryptionKey: seedData.encryptionKey,
          encryptedSeed: seedData.encryptedSeedBuffer
        })

        const result = await mockRpc.handlers.callMethod({
          methodName: 'getAddress',
          network: 'ethereum',
          accountIndex: 0
        })
        assert.ok(result.result)
      })

      test('should leave a network unrestricted when allowedMethods is set but omits that network', async () => {
        context.allowedMethods = { spark: { methods: ['getAddress'] } }
        registerRpcHandlers(mockRpc, context)

        const mnemonic = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about'
        const seedData = await mockRpc.handlers.getSeedAndEntropyFromMnemonic({ mnemonic })
        await mockRpc.handlers.initializeWDK({
          config: JSON.stringify({ networks: { ethereum: { blockchain: 'ethereum', config: { rpcUrl: 'https://eth.example.com' } } } }),
          encryptionKey: seedData.encryptionKey,
          encryptedSeed: seedData.encryptedSeedBuffer
        })

        const result = await mockRpc.handlers.callMethod({
          methodName: 'getBalance',
          network: 'ethereum',
          accountIndex: 0
        })
        assert.ok(result.result)
      })

      test('should block a method not in allowedMethods for a protocol surface nested under network/protocolType/protocolName', async () => {
        context.allowedMethods = { ethereum: { protocols: { swap: { uniswap: { methods: ['quoteSwap'] } } } } }
        registerRpcHandlers(mockRpc, context)

        const mnemonic = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about'
        const seedData = await mockRpc.handlers.getSeedAndEntropyFromMnemonic({ mnemonic })
        await mockRpc.handlers.initializeWDK({
          config: JSON.stringify({ networks: { ethereum: { blockchain: 'ethereum', config: { rpcUrl: 'https://eth.example.com' } } } }),
          encryptionKey: seedData.encryptionKey,
          encryptedSeed: seedData.encryptedSeedBuffer
        })

        const callOptions = { protocolType: 'swap', protocolName: 'uniswap' }

        // Blocked: ethereum.protocols.swap.uniswap only allows 'quoteSwap'.
        await assert.rejects(
          async () => await mockRpc.handlers.callMethod({
            methodName: 'swap',
            network: 'ethereum',
            accountIndex: 0,
            options: JSON.stringify(callOptions)
          }),
          /not allowed/
        )

        // Allowed: 'quoteSwap' is listed for that surface.
        const result = await mockRpc.handlers.callMethod({
          methodName: 'quoteSwap',
          network: 'ethereum',
          accountIndex: 0,
          options: JSON.stringify(callOptions)
        })
        assert.ok(result.result)
      })

      test('should not let allowedMethods for one network leak to the same protocolName on a different network', async () => {
        // WDK scopes a protocol label to its own blockchain (see registerProtocol
        // in wdk.js), so the same protocolName ('uniswap') on two networks must
        // be treated as two independent surfaces — nesting under network makes
        // that structurally impossible to conflate.
        context.allowedMethods = { ethereum: { protocols: { swap: { uniswap: { methods: ['quoteSwap'] } } } } }
        registerRpcHandlers(mockRpc, context)

        const mnemonic = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about'
        const seedData = await mockRpc.handlers.getSeedAndEntropyFromMnemonic({ mnemonic })
        await mockRpc.handlers.initializeWDK({
          config: JSON.stringify({
            networks: {
              ethereum: { blockchain: 'ethereum', config: { rpcUrl: 'https://eth.example.com' } },
              spark: { blockchain: 'spark', config: { rpcUrl: 'https://spark.example.com' } }
            }
          }),
          encryptionKey: seedData.encryptionKey,
          encryptedSeed: seedData.encryptedSeedBuffer
        })

        const callOptions = { protocolType: 'swap', protocolName: 'uniswap' }

        // spark isn't in allowedMethods at all, so it stays unrestricted even
        // though ethereum.protocols.swap.uniswap is locked down to 'quoteSwap'.
        const result = await mockRpc.handlers.callMethod({
          methodName: 'swap',
          network: 'spark',
          accountIndex: 0,
          options: JSON.stringify(callOptions)
        })
        assert.ok(result.result)
      })

      test('should leave protocol surfaces unrestricted when a network entry only restricts methods', async () => {
        // A network entry with `methods` but no `protocols` key must not
        // accidentally restrict (or deny) protocol calls on that network.
        context.allowedMethods = { ethereum: { methods: ['getAddress'] } }
        registerRpcHandlers(mockRpc, context)

        const mnemonic = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about'
        const seedData = await mockRpc.handlers.getSeedAndEntropyFromMnemonic({ mnemonic })
        await mockRpc.handlers.initializeWDK({
          config: JSON.stringify({ networks: { ethereum: { blockchain: 'ethereum', config: { rpcUrl: 'https://eth.example.com' } } } }),
          encryptionKey: seedData.encryptionKey,
          encryptedSeed: seedData.encryptedSeedBuffer
        })

        const result = await mockRpc.handlers.callMethod({
          methodName: 'swap',
          network: 'ethereum',
          accountIndex: 0,
          options: JSON.stringify({ protocolType: 'swap', protocolName: 'uniswap' })
        })
        assert.ok(result.result)
      })

      test('should not let an unrecognized protocolType bypass a network-level restriction', async () => {
        context.allowedMethods = { ethereum: { methods: ['getAddress'] } }
        registerRpcHandlers(mockRpc, context)

        const mnemonic = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about'
        const seedData = await mockRpc.handlers.getSeedAndEntropyFromMnemonic({ mnemonic })
        await mockRpc.handlers.initializeWDK({
          config: JSON.stringify({ networks: { ethereum: { blockchain: 'ethereum', config: { rpcUrl: 'https://eth.example.com' } } } }),
          encryptionKey: seedData.encryptionKey,
          encryptedSeed: seedData.encryptedSeedBuffer
        })

        await assert.rejects(
          async () => await mockRpc.handlers.callMethod({
            methodName: 'getBalance',
            network: 'ethereum',
            accountIndex: 0,
            options: JSON.stringify({ protocolType: 'MOCK_PROTOCOL_TYPE', protocolName: 'MOCK_PROTOCOL_NAME' })
          }),
          /not allowed/
        )
      })
    })
  })

  describe('dispose', () => {
    test('should reject with BAD_REQUEST and dispose nothing when blockchains is not a list', async () => {
      registerRpcHandlers(mockRpc, context)
      const mnemonic = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about'
      const seedData = await mockRpc.handlers.getSeedAndEntropyFromMnemonic({ mnemonic })
      const config = JSON.stringify({ networks: { ethereum: { blockchain: 'ethereum', config: { rpcUrl: 'https://eth.example.com' } } } })
      await mockRpc.handlers.initializeWDK({ config, encryptionKey: seedData.encryptionKey, encryptedSeed: seedData.encryptedSeedBuffer })
      const wdk = context.wdk

      const call = mockRpc.handlers.dispose({ blockchains: 'ethereum' })

      await assert.rejects(call, (error) => {
        assert.strictEqual(error.code, 'BAD_REQUEST')
        assert.deepStrictEqual(JSON.parse(error.message), {
          code: 'BAD_REQUEST',
          name: 'Error',
          message: 'blockchains must be a list of blockchain names'
        })
        return true
      })
      assert.strictEqual(context.wdk, wdk)
      assert.deepStrictEqual(Object.keys(context.wdk.wallets), ['ethereum'])
    })

    test('should dispose what an initializeWDK created when it is called before the initializeWDK has answered', async () => {
      registerRpcHandlers(mockRpc, context)
      const mnemonic = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about'
      const seedData = await mockRpc.handlers.getSeedAndEntropyFromMnemonic({ mnemonic })
      const config = JSON.stringify({ networks: { ethereum: { blockchain: 'ethereum', config: { rpcUrl: 'https://eth.example.com' } } } })

      // Both are called in the same turn, as when their two frames arrive together.
      const initialized = mockRpc.handlers.initializeWDK({ config, encryptionKey: seedData.encryptionKey, encryptedSeed: seedData.encryptedSeedBuffer })
      const disposed = mockRpc.handlers.dispose({})

      assert.deepStrictEqual(await initialized, { status: 'initialized' })
      assert.deepStrictEqual(await disposed, { status: 'disposed' })
      assert.strictEqual(context.wdk, null)
      assert.strictEqual(context.wdkSeedBuffer, null)
    })

    test('should dispose WDK instance', async () => {
      registerRpcHandlers(mockRpc, context)

      // Initialize WDK first
      const mnemonic = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about'
      const seedData = await mockRpc.handlers.getSeedAndEntropyFromMnemonic({ mnemonic })
      const config = {
        networks: {
          ethereum: { blockchain: 'ethereum', config: { rpcUrl: 'https://eth.example.com' } },
          spark: { blockchain: 'spark', config: { rpcUrl: 'https://spark.example.com' } }
        }
      }
      await mockRpc.handlers.initializeWDK({
        config: JSON.stringify(config),
        encryptionKey: seedData.encryptionKey,
        encryptedSeed: seedData.encryptedSeedBuffer
      })

      assert.ok(context.wdk, 'WDK should be initialized')

      // Dispose
      await mockRpc.handlers.dispose()

      assert.strictEqual(context.wdk, null, 'WDK should be disposed')
    })

    test('should handle dispose when WDK not initialized', async () => {
      registerRpcHandlers(mockRpc, context)

      // Should not throw
      await mockRpc.handlers.dispose()
      assert.strictEqual(context.wdk, null)
    })

    test('closes hosted module instances via the runtime on dispose', async () => {
      const instanceClose = mock.fn()
      context.moduleManagers = {
        addressBook: { createModule: () => ({ close: instanceClose }) }
      }
      registerRpcHandlers(mockRpc, context)

      // Construct a module (as WDK init would) so there's something to tear down.
      await context.moduleRuntime.construct('addressBook', {}, Buffer.alloc(64, 0xab))
      context.wdk = { dispose: mock.fn() }

      await mockRpc.handlers.dispose()

      assert.strictEqual(instanceClose.mock.callCount(), 1, 'module instance closed on dispose')
      assert.strictEqual(context.moduleInstances.size, 0, 'module instances cleared')
      assert.strictEqual(context.wdk, null, 'WDK disposed')
    })

    test('dispose (full) zeroes the retained seed buffer', async () => {
      registerRpcHandlers(mockRpc, context)

      const mnemonic = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about'
      const seedData = await mockRpc.handlers.getSeedAndEntropyFromMnemonic({ mnemonic })
      const config = {
        networks: { ethereum: { blockchain: 'ethereum', config: { rpcUrl: 'https://eth.example.com' } } }
      }
      await mockRpc.handlers.initializeWDK({
        config: JSON.stringify(config),
        encryptionKey: seedData.encryptionKey,
        encryptedSeed: seedData.encryptedSeedBuffer
      })

      const seedBuffer = context.wdkSeedBuffer
      assert.ok(Buffer.isBuffer(seedBuffer), 'seed buffer should be retained on context')
      assert.ok(seedBuffer.some(byte => byte !== 0), 'seed buffer should hold real data before dispose')

      await mockRpc.handlers.dispose()

      assert.strictEqual(context.wdkSeedBuffer, null, 'seed buffer reference cleared on full dispose')
      assert.ok(seedBuffer.every(byte => byte === 0), 'seed buffer zeroed on full dispose')
    })

    test('dispose (targeted, per-blockchain) does not zero the seed buffer', async () => {
      registerRpcHandlers(mockRpc, context)

      const mnemonic = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about'
      const seedData = await mockRpc.handlers.getSeedAndEntropyFromMnemonic({ mnemonic })
      const config = {
        networks: { ethereum: { blockchain: 'ethereum', config: { rpcUrl: 'https://eth.example.com' } } }
      }
      await mockRpc.handlers.initializeWDK({
        config: JSON.stringify(config),
        encryptionKey: seedData.encryptionKey,
        encryptedSeed: seedData.encryptedSeedBuffer
      })

      const original = Buffer.from(context.wdkSeedBuffer)

      await mockRpc.handlers.dispose({ blockchains: ['ethereum'] })

      assert.ok(context.wdkSeedBuffer, 'seed buffer stays retained — wallet is still running')
      assert.deepStrictEqual(context.wdkSeedBuffer, original, 'seed buffer left untouched on a targeted dispose')
    })

    test('config-only re-init does not zero the seed the existing WDK instance still holds', async () => {
      registerRpcHandlers(mockRpc, context)

      const mnemonic = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about'
      const config = {
        networks: { ethereum: { blockchain: 'ethereum', config: { rpcUrl: 'https://eth.example.com' } } }
      }

      const seedData = await mockRpc.handlers.getSeedAndEntropyFromMnemonic({ mnemonic })
      await mockRpc.handlers.initializeWDK({
        config: JSON.stringify(config),
        encryptionKey: seedData.encryptionKey,
        encryptedSeed: seedData.encryptedSeedBuffer
      })

      const wdkInstance = context.wdk
      const seedBuffer = context.wdkSeedBuffer
      const original = Buffer.from(seedBuffer)
      assert.ok(original.some(byte => byte !== 0), 'seed buffer should hold real data before re-init')

      const result = await mockRpc.handlers.initializeWDK({
        config: JSON.stringify(config)
      })

      assert.strictEqual(result.status, 'initialized')
      assert.strictEqual(context.wdk, wdkInstance, 'same WDK instance reused — no new seed was provided')
      assert.strictEqual(context.wdkSeedBuffer, seedBuffer, 'same retained seed buffer')
      assert.deepStrictEqual(seedBuffer, original, 'seed bytes not wiped on config-only re-init')
      assert.deepStrictEqual(context.wdk.seed, original, 'WDK still holds the live seed (same buffer, not zeros)')
      assert.ok(context.wdk.wallets.ethereum, 'wallets re-registered after dispose')
    })

    test('re-init zeroes the previous seed buffer', async () => {
      registerRpcHandlers(mockRpc, context)

      const mnemonic = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about'
      const config = {
        networks: { ethereum: { blockchain: 'ethereum', config: { rpcUrl: 'https://eth.example.com' } } }
      }

      const seedData1 = await mockRpc.handlers.getSeedAndEntropyFromMnemonic({ mnemonic })
      await mockRpc.handlers.initializeWDK({
        config: JSON.stringify(config),
        encryptionKey: seedData1.encryptionKey,
        encryptedSeed: seedData1.encryptedSeedBuffer
      })
      const firstSeedBuffer = context.wdkSeedBuffer
      assert.ok(firstSeedBuffer.some(byte => byte !== 0), 'first seed buffer should hold real data')

      const seedData2 = await mockRpc.handlers.getSeedAndEntropyFromMnemonic({ mnemonic })
      await mockRpc.handlers.initializeWDK({
        config: JSON.stringify(config),
        encryptionKey: seedData2.encryptionKey,
        encryptedSeed: seedData2.encryptedSeedBuffer
      })

      assert.ok(firstSeedBuffer.every(byte => byte === 0), 'previous seed buffer zeroed on re-init')
      assert.notStrictEqual(context.wdkSeedBuffer, firstSeedBuffer, 'context now holds the new seed buffer')
    })
  })
})
