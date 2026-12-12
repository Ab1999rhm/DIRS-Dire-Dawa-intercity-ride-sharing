const fs = require('fs');
const path = require('path');
const vm = require('vm');

const serviceWorkerSource = fs.readFileSync(
  path.resolve(__dirname, '../public/sw.js'),
  'utf8'
);

const createServiceWorker = (fetchImpl, cache) => {
  const listeners = {};
  const self = {
    location: { origin: 'https://dirs.example' },
    addEventListener: (type, listener) => {
      listeners[type] = listener;
    }
  };
  const caches = {
    open: jest.fn(async () => cache)
  };

  vm.runInNewContext(serviceWorkerSource, {
    self,
    caches,
    fetch: fetchImpl,
    URL,
    Response,
    console
  });

  return listeners;
};

const requestNavigation = async (listener) => {
  let responsePromise;
  listener({
    request: {
      url: 'https://dirs.example/configuration',
      mode: 'navigate',
      method: 'GET'
    },
    respondWith: (promise) => {
      responsePromise = promise;
    }
  });
  return responsePromise;
};

const requestManifest = async (listener, request) => {
  let responsePromise;
  listener({
    request,
    respondWith: (promise) => {
      responsePromise = promise;
    }
  });
  return responsePromise;
};

const requestScript = async (listener, request) => {
  let responsePromise;
  listener({
    request,
    respondWith: (promise) => {
      responsePromise = promise;
    }
  });
  return responsePromise;
};

describe('service worker app-shell caching', () => {
  test('serves the cached app shell when a navigation gets a server error', async () => {
    const appShell = { source: 'cached-index' };
    const cache = {
      match: jest.fn(async (key) => key === '/index.html' ? appShell : undefined),
      put: jest.fn()
    };
    const listeners = createServiceWorker(
      jest.fn(async () => ({ ok: false, status: 503 })),
      cache
    );

    await expect(requestNavigation(listeners.fetch)).resolves.toBe(appShell);
    expect(cache.match).toHaveBeenCalledWith('/index.html');
  });

  test('stores successful SPA navigations under the canonical app-shell key', async () => {
    const response = { ok: true, clone: jest.fn(() => ({ cached: true })) };
    const cache = {
      match: jest.fn(async () => undefined),
      put: jest.fn()
    };
    const listeners = createServiceWorker(jest.fn(async () => response), cache);

    await expect(requestNavigation(listeners.fetch)).resolves.toBe(response);
    expect(cache.put).toHaveBeenCalledWith('/index.html', { cached: true });
  });

  test('serves the cached manifest when its request gets a server error', async () => {
    const request = {
      url: 'https://dirs.example/manifest.json',
      mode: 'cors',
      method: 'GET',
      destination: 'manifest'
    };
    const manifest = { name: 'cached manifest' };
    const cache = {
      match: jest.fn(async (key) => key === request ? manifest : undefined),
      put: jest.fn()
    };
    const listeners = createServiceWorker(
      jest.fn(async () => ({ ok: false, status: 503 })),
      cache
    );

    await expect(requestManifest(listeners.fetch, request)).resolves.toBe(manifest);
    expect(cache.match).toHaveBeenCalledWith(request);
  });

  test('does not use a cached stale script when the current deployment no longer serves it', async () => {
    const request = {
      url: 'https://dirs.example/static/js/old-hash.chunk.js',
      mode: 'cors',
      method: 'GET',
      destination: 'script'
    };
    const staleScript = { source: 'old bundle' };
    const cache = {
      match: jest.fn(async () => staleScript),
      put: jest.fn()
    };
    const missingAsset = { ok: false, status: 404 };
    const listeners = createServiceWorker(jest.fn(async () => missingAsset), cache);

    await expect(requestScript(listeners.fetch, request)).resolves.toBe(missingAsset);
    expect(cache.match).not.toHaveBeenCalled();
  });
});
