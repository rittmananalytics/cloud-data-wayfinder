/*
 * Shows a Wayfinder dashboard, or one item from it, inside another web page.
 *
 *   <div id="rides"></div>
 *   <script src="https://wayfinder.example.com/embed.js"></script>
 *   <script>
 *     Wayfinder.embed("#rides", { token: () => fetch("/wayfinder-token").then((r) => r.text()) });
 *   </script>
 *
 * Options:
 *   token   The token, or a function that returns one (or a promise of one). A function is called
 *           again when the token expires, so the viewer does not have to reload the page.
 *   title   Name of the frame for screen readers. "Dashboard" when absent.
 *   height  A fixed height such as "600px". When absent, the frame is as tall as its content.
 *   url     Address of Wayfinder. When absent, the address this script came from.
 *
 * Returns { iframe, remove() }.
 */
(function () {
  "use strict";
  var script = document.currentScript;
  var home = script && script.src ? new URL(script.src).origin : "";

  function embed(target, options) {
    var box = typeof target === "string" ? document.querySelector(target) : target;
    if (!box) throw new Error("Wayfinder: there is no element " + target);
    if (!options || !options.token) throw new Error("Wayfinder: a token is needed");
    var origin = options.url ? new URL(options.url).origin : home;
    var iframe = document.createElement("iframe");
    iframe.title = options.title || "Dashboard";
    iframe.style.cssText = "display:block;width:100%;border:0;height:" + (options.height || "400px");

    function newToken() {
      return Promise.resolve(typeof options.token === "function" ? options.token() : options.token).then(String);
    }
    function heard(e) {
      if (e.source !== iframe.contentWindow || e.origin !== origin || !e.data) return;
      if (e.data.type === "wayfinder:height" && !options.height) {
        iframe.style.height = Math.max(0, Number(e.data.height) || 0) + "px";
      } else if (e.data.type === "wayfinder:expired" && typeof options.token === "function") {
        newToken().then(function (token) {
          iframe.contentWindow.postMessage({ type: "wayfinder:token", token: token }, origin);
        }).catch(function (error) { console.error("Wayfinder: could not get a token", error); });
      }
    }
    window.addEventListener("message", heard);
    newToken().then(function (token) {
      iframe.src = origin + "/embed#t=" + encodeURIComponent(token);
      box.appendChild(iframe);
    }).catch(function (error) { console.error("Wayfinder: could not get a token", error); });

    return {
      iframe: iframe,
      remove: function () { window.removeEventListener("message", heard); iframe.remove(); },
    };
  }

  window.Wayfinder = { embed: embed };
})();
