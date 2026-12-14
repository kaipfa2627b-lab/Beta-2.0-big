/**
 * Copyright 2018 Google Inc. All Rights Reserved.
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *     http://www.apache.org/licenses/LICENSE-2.0
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

// If the loader is already loaded, just stop.
if (!self.define) {
  let registry = {};

  // Used for `eval` and `importScripts` where we can't get script URL by other means.
  // In both cases, it's safe to use a global var because those functions are synchronous.
  let nextDefineUri;

  const singleRequire = (uri, parentUri) => {
    uri = new URL(uri + ".js", parentUri).href;
    return registry[uri] || (
      
        new Promise(resolve => {
          if ("document" in self) {
            const script = document.createElement("script");
            script.src = uri;
            script.onload = resolve;
            document.head.appendChild(script);
          } else {
            nextDefineUri = uri;
            importScripts(uri);
            resolve();
          }
        })
      
      .then(() => {
        let promise = registry[uri];
        if (!promise) {
          throw new Error(`Module ${uri} didn’t register its module`);
        }
        return promise;
      })
    );
  };

  self.define = (depsNames, factory) => {
    const uri = nextDefineUri || ("document" in self ? document.currentScript.src : "") || location.href;
    if (registry[uri]) {
      // Module is already loading or loaded.
      return;
    }
    let exports = {};
    const require = depUri => singleRequire(depUri, uri);
    const specialDeps = {
      module: { uri },
      exports,
      require
    };
    registry[uri] = Promise.all(depsNames.map(
      depName => specialDeps[depName] || require(depName)
    )).then(deps => {
      factory(...deps);
      return exports;
    });
  };
}
define(['./workbox-7e5eb42b'], (function (workbox) { 'use strict';

  self.skipWaiting();
  workbox.clientsClaim();
  /**
   * The precacheAndRoute() method efficiently caches and responds to
   * requests for URLs in the manifest.
   * See https://goo.gl/S9QRab
   */
  workbox.precacheAndRoute([{
    "url": "registerSW.js",
    "revision": "1872c500de691dce40960bb85481de07"
  }, {
    "url": "pwa-maskable-512x512.png",
    "revision": "ed0bdc313942e1360fb9547f02cd722a"
  }, {
    "url": "pwa-512x512.png",
    "revision": "535cf307011917224cc63ab2db773628"
  }, {
    "url": "pwa-192x192.png",
    "revision": "b023b96de6fabc4185d15d197a32b1c7"
  }, {
    "url": "index.html",
    "revision": "17f95bb4be1f825e871e763553ed05ac"
  }, {
    "url": "icon.svg",
    "revision": "d928126b5c85b55a52e4d07300305376"
  }, {
    "url": "apple-touch-icon.png",
    "revision": "133b6c857711c105e4d9a26b0324741e"
  }, {
    "url": "src/assets/images/worksheet_scanner_hero_1796931379995.jpg",
    "revision": "4750855cf1eae1b8dbc47ce966476997"
  }, {
    "url": "src/assets/images/os_wallpaper_light_1796930751277.jpg",
    "revision": "41bdc853fb3ee3a80cdb59a192e78f68"
  }, {
    "url": "src/assets/images/os_wallpaper_dark_1796930751911.jpg",
    "revision": "463b271e3e8960b833b7a4855a8eb72b"
  }, {
    "url": "src/assets/images/netffly_tablet_livingroom_1797221952599.jpg",
    "revision": "ac80cd1ebacdb8e2a13ad6d6c597266e"
  }, {
    "url": "src/assets/images/netffly_mobile_offline_1797221953015.jpg",
    "revision": "eba480e6ef183152b41622be57e9ac1f"
  }, {
    "url": "src/assets/images/netffly_hero_cinema_1797221952761.jpg",
    "revision": "4eefc1dfef27f68fd40bf58ce4500207"
  }, {
    "url": "assets/pdf.worker.min-CIqJB0yW.mjs",
    "revision": null
  }, {
    "url": "assets/index-DJAixikP.js",
    "revision": null
  }, {
    "url": "assets/index-CsZwli7V.css",
    "revision": null
  }, {
    "url": "assets/aistudio/Screenshot_20261214_143827_LernOS_Handy_0ecdde40.jpg",
    "revision": null
  }, {
    "url": "assets/aistudio/Screenshot_20261214_135004_LernOS_Tablet_625adfb2.jpg",
    "revision": null
  }, {
    "url": "assets/aistudio/Screenshot_20261214_134608_LernOS_Scanner_f882ab11.jpg",
    "revision": null
  }, {
    "url": "assets/aistudio/Screenshot_20261214_084800_Opera_6117648d.jpg",
    "revision": null
  }, {
    "url": "assets/aistudio/Screenshot_20261214_075536_Chrome_f0fa8cf6.jpg",
    "revision": null
  }, {
    "url": "assets/aistudio/Screenshot_20261214_060250_LernOS_Tablet_2f5f5fce.jpg",
    "revision": null
  }, {
    "url": "apple-touch-icon.png",
    "revision": "133b6c857711c105e4d9a26b0324741e"
  }, {
    "url": "icon.svg",
    "revision": "d928126b5c85b55a52e4d07300305376"
  }, {
    "url": "pwa-192x192.png",
    "revision": "b023b96de6fabc4185d15d197a32b1c7"
  }, {
    "url": "pwa-512x512.png",
    "revision": "535cf307011917224cc63ab2db773628"
  }, {
    "url": "pwa-maskable-512x512.png",
    "revision": "ed0bdc313942e1360fb9547f02cd722a"
  }, {
    "url": "manifest.webmanifest",
    "revision": "175986506dc25aeb98035afbd6903c83"
  }], {});
  workbox.cleanupOutdatedCaches();
  workbox.registerRoute(new workbox.NavigationRoute(workbox.createHandlerBoundToURL("index.html"), {
    denylist: [/^\/api\//, /^\/downloads\//, /^\/aaa\/.*\.(apk|zip)$/i, /^\/__\//]
  }));

}));
