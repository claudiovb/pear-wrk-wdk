export enum LogType {
  INFO = 1,
  ERROR = 2,
  DEBUG = 3,
}

export interface LogRequest {
  type?: LogType;
  data?: string | null;
}

/** @deprecated */
export interface WorkletStartRequest {
  enableDebugLogs?: number;
  seedPhrase?: string | null;
  seedBuffer?: string | null;
  config: string; // JSON string of network configurations
}

export interface WorkletStartResponse {
  status?: string | null;
}

// The ping command carries no fields, in either direction.
export type PingRequest = Record<string, never>;

export type PingResponse = Record<string, never>;

export interface DisposeRequest {
  // Optional list of blockchains to dispose. Omit to dispose the entire WDK instance.
  blockchains?: string[] | null;
}

export interface DisposeResponse {
  // Sent once the teardown has finished.
  status: 'disposed';
}

export interface RpcContext {
  // WDK instance (can be null)
  wdk: any;

  // The decrypted seed Buffer that was handed to `wdk`'s constructor.
  // Retained here purely so it can be zeroed later — WDK itself never
  // zeroes it (verified: it retains the same reference for its whole
  // life, reused on every registerWallet() call, and dispose() never
  // touches it). null when no seed-backed WDK instance is live.
  wdkSeedBuffer?: Buffer | null;

  // WDK class constructor
  WDK: new (...args: any[]) => any;

  // Wallet managers map
  walletManagers: Record<string, unknown>;

  // Protocol managers map
  protocolManagers: Record<string, unknown>;

  // WDK load error (if any)
  wdkLoadError?: any;

  // Generic module managers (from the bundler-generated entry). Optional.
  moduleManagers?: Record<string, WdkModuleManager>;

  // Live module runtime (set by registerRpcHandlers when modules are configured).
  moduleRuntime?: any;

  // Live module instances, managed by the runtime. Optional.
  moduleInstances?: Map<string, any>;

  // Capabilities injected into modules (reserved; empty by default). Optional.
  capabilities?: Record<string, any>;

  // Set by a debug build only: the errors returned to the host then also
  // carry the stack trace of the thrown error and of each of its causes,
  // and so does the `error` event of a module that fails to construct.
  // Off by default. It is part of the bundle, so a host cannot turn it on.
  debug?: boolean;

  // Optional but recommended: without this, callMethod can invoke any method
  // on the resolved account/protocol object, including fund-moving or
  // key-export operations. Shaped like WDK's own protocol storage:
  // https://github.com/tetherto/wdk. Only restricts the surfaces you list —
  // any level left out (a network, `protocols`, a protocolType, a
  // protocolName, or `methods` itself) stays fully unrestricted, so this is
  // opt-in one surface at a time.
  //
  // Example:
  // {
  //   ethereum: {
  //     methods: ['getAddress', 'getBalance'],
  //     protocols: { swap: { uniswap: { methods: ['quoteSwap'] } } }
  //   }
  // }
  allowedMethods?: Record<string, NetworkAllowedMethods>;

  // Optional but recommended: without this, callModule can invoke any method
  // on a bundled module instance. Keyed by module name — modules aren't
  // scoped to a blockchain or protocol, so each entry is just
  // `{ methods: [...] }`. A module left out of this map (or the map being
  // unset entirely) stays unrestricted.
  allowedModuleMethods?: Record<string, ProtocolAllowedMethods>;
}

export interface ProtocolAllowedMethods {
  // Methods allowed on this protocol surface. Omit to leave unrestricted.
  methods?: string[];
}

// protocolName -> allowed methods, for one protocol type (e.g. all 'swap' protocols).
export interface ProtocolNameAllowedMethods {
  [protocolName: string]: ProtocolAllowedMethods;
}

// protocolType -> ProtocolNameAllowedMethods (e.g. 'swap', 'bridge', 'lending', 'fiat').
export interface ProtocolTypeAllowedMethods {
  [protocolType: string]: ProtocolNameAllowedMethods;
}

export interface NetworkAllowedMethods extends ProtocolAllowedMethods {
  // Omit a level (protocols, a protocolType, or a protocolName) to leave it unrestricted.
  protocols?: ProtocolTypeAllowedMethods;
}

/**
 * The contract a bundled WDK module must satisfy (produced by the
 * wdk-worklet-bundler `modules` codegen). pear-wrk-wdk drives this generically.
 */
export interface WdkModuleManager {
  // Events forwarded host-ward as moduleEvent (e.g. ['update'])
  events?: string[];
  // Declares that the module needs key material, and which: its key is
  // HMAC-SHA256 with this salt as the HMAC key and the seed as the message (the
  // extract step of HKDF-SHA256). A module without a salt gets no key.
  keySalt?: string;
  // Constructs the module instance from the module context object. A module that
  // needs storage builds it from `config` (e.g. config.storagePath) and tears it
  // down in its own close(). `key` is the 32-byte key of the module, or null when
  // it declares no `keySalt`; the seed itself is never passed. The key is zeroed
  // when the construction ends (the factory returns or throws, or the promise it
  // returned settles), so the module derives what it needs from it before that.
  createModule: (ctx: {
    key: Buffer | null;
    config: any;
    capabilities: Record<string, any>;
    emit: (event: string, payload?: any) => void;
  }) => any | Promise<any>;
}

export interface CallModuleRequest {
  module: string;
  method: string;
  args?: string; // JSON string of arguments
}

export interface CallModuleResponse {
  result?: string | null; // JSON string of method result
}

export interface ModuleEventRequest {
  module: string;
  event: string;
  payload?: string | null; // JSON string
}

export interface CallMethodRequest {
  // The method name to call on the account (e.g., 'getAddress', 'getBalance')
  methodName: string;

  // Network name (e.g., 'ethereum', 'spark')
  network: string;

  // Account index
  accountIndex: number;

  // JSON string of arguments to pass to the method
  args?: string;

  // JSON string of CallMethodOptions
  options?: string;
}

export interface CallMethodResponse {
  result?: string | null; // JSON string of method result
}

export interface CallMethodOptions {
  // Protocol type (e.g., 'swap', 'swidge', 'bridge', 'lending', 'fiat')
  protocolType: ProtocolType;

  // Protocol name (e.g., 'USDT0')
  protocolName: string;
}

export interface WdkInitializeParams {
  encryptionKey?: Buffer;
  encryptedSeed?: Buffer;

  // JSON string of WdkWorkletConfig
  config: string;
}

export interface WdkResetWalletParams {
  // JSON string of WdkWorkletConfig
  config: string
}

export interface WdkGenerateEntropyParams {
  wordCount: 12 | 24;
}

export interface WdkEntropyResult {
  encryptionKey: Buffer;
  encryptedSeedBuffer: Buffer;
  encryptedEntropyBuffer: Buffer;
}

export interface WdkGetMnemonicParams {
  encryptedEntropy: Buffer;
  encryptionKey: Buffer;
}

export enum ProtocolType {
  SWAP = "swap",
  SWIDGE = "swidge",
  BRIDGE = "bridge",
  LENDING = "lending",
  FIAT = "fiat",
}

/**
 * Network configuration map
 * Keys are network names (e.g., 'ethereum', 'spark')
 * Values are network-specific configuration objects
 */
export interface NetworkConfig {
  blockchain: string;
  config: unknown;
}

export interface ProtocolConfig {
  blockchain: string;
  protocolName: string;
  config: unknown;
}

/**
 * Worklet configuration object
 * 
 * Example:
 * {
 *   networks: {
 *     ethereum: {
 *       blockchain: 'ethereum',
 *       config: { ... }
 *     },
 *     bitcoin: {
 *       blockchain: 'bitcoin',
 *       config: { ... }
 *     }
 *   },
 *   protocols: {
 *     aaveLending: {
 *       protocolName: 'aaveLending',
 *       blockchain: 'ethereum',
 *       config: { ... }
 *     },
 *     uniswap: {
 *       protocolName: 'uniswap',
 *       blockchain: 'polygon',
 *       config: { ... }
 *     }
 *   }
 * }
 */
export interface WdkWorkletConfig {
  networks: {
    [blockchain: string]: NetworkConfig
  };
  protocols?: {
    [protocolName: string]: ProtocolConfig
  };
  // Per-module runtime config (storagePath, namespace, mirrors, …), constructed
  // at WDK init alongside networks/protocols.
  modules?: {
    [moduleName: string]: Record<string, unknown>
  };
}
