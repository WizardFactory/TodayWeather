// CloudFront Function (cloudfront-js-2.0) for todayweather.ai landing sub-pages.
// Rewrites only explicitly allowlisted landing sub-pages to their S3 index.html
// objects, redirects their trailing-slash-free aliases (301) while preserving
// query strings, and passes root, protected paths, and unknown paths untouched
// so unknown paths never resolve to 200.
function handler(event) {
  var request = event.request;
  if (request.method !== "GET" && request.method !== "HEAD") {
    return {
      statusCode: 405,
      statusDescription: "Method Not Allowed",
      headers: { allow: { value: "GET, HEAD" } },
    };
  }

  var uri;
  try {
    uri = decodeURIComponent(request.uri);
  } catch (_) {
    return { statusCode: 400, statusDescription: "Bad Request" };
  }

  if (
    uri.indexOf("..") !== -1 ||
    uri.indexOf("\\") !== -1 ||
    uri.indexOf("\u0000") !== -1
  ) {
    return { statusCode: 400, statusDescription: "Bad Request" };
  }

  var SUBPAGES = {
    "/ko/compare": "/ko/compare/index.html",
    "/ko/widget": "/ko/widget/index.html",
  };

  function hasSubpage(path) {
    return Object.prototype.hasOwnProperty.call(SUBPAGES, path);
  }

  function serializeQuery(qs) {
    if (!qs) return "";
    var parts = [];
    var keys = Object.keys(qs);
    for (var i = 0; i < keys.length; i++) {
      var key = keys[i];
      var entry = qs[key];
      if (!entry) continue;
      if (entry.multiValue && entry.multiValue.length) {
        for (var j = 0; j < entry.multiValue.length; j++) {
          var mv = entry.multiValue[j].value;
          parts.push(mv === "" ? key : key + "=" + mv);
        }
      } else if (typeof entry.value === "string") {
        parts.push(entry.value === "" ? key : key + "=" + entry.value);
      }
    }
    return parts.length ? "?" + parts.join("&") : "";
  }

  if (uri.length > 1 && uri.charAt(uri.length - 1) === "/") {
    var trimmed = uri.slice(0, -1);
    if (hasSubpage(trimmed)) {
      request.uri = SUBPAGES[trimmed];
      return request;
    }
  } else if (hasSubpage(uri)) {
    return {
      statusCode: 301,
      statusDescription: "Moved Permanently",
      headers: {
        location: { value: uri + "/" + serializeQuery(request.querystring) },
        "cache-control": { value: "public, max-age=3600" },
      },
    };
  }

  return request;
}
