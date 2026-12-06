import { describe, it, expect } from "vitest";
import { sanitize } from "./sanitize";
import { deriveRoots } from "./autoBrand";
import { detectShortForms } from "./suggest";
import { findLeftovers } from "./leftover";

const domains = ["myportweb.am"];
const brands = ["myportweb", "portweb"];
const repDomain = "example.com";
const repBrand = "example";

describe("Report Sanitizer", () => {
  it("1. replaces subdomain host", () => {
    const res = sanitize("Host: account.myportweb.am", domains, brands, repDomain, repBrand);
    expect(res.text).toBe("Host: account.example.com");
  });

  it("2. replaces brand in header preserving case style", () => {
    const res = sanitize("X-MyPortWeb-Token: abc", domains, brands, repDomain, repBrand);
    expect(res.text).toBe("X-Example-Token: abc");
  });

  it("3. replaces brand in cookie name and domain in Set-Cookie", () => {
    const res = sanitize(
      "Set-Cookie: Portweb_sid=1; Domain=.myportweb.am",
      domains,
      brands,
      repDomain,
      repBrand
    );
    expect(res.text).toBe("Set-Cookie: Example_sid=1; Domain=.example.com");
  });

  it("4. replaces JSON-escaped URLs", () => {
    const res = sanitize(
      "https:\\/\\/api.myportweb.am\\/login",
      domains,
      brands,
      repDomain,
      repBrand
    );
    expect(res.text).toBe("https:\\/\\/api.example.com\\/login");
  });

  it("5. replaces URL-encoded dot domain", () => {
    const res = sanitize("myportweb%2Eam", domains, brands, repDomain, repBrand);
    expect(res.text).toBe("example.com");
  });

  it("6. auto-derives brand from domain when Brand names field is empty", () => {
    const res = sanitize(
      "X-Snapchat-Client-Auth: a\nHost: gcp.api.snapchat.com",
      ["snapchat.com"],
      [],
      repDomain,
      repBrand
    );
    expect(res.text).toBe("X-Example-Client-Auth: a\nHost: gcp.api.example.com");
  });

  it("7. detects short forms in headers and auto-adds them for replacement", () => {
    const text = "x-snap-access-tokens: a\nx-snap-refresh-token: b";
    const roots = deriveRoots(["snapchat.com"], []);
    const shortForms = detectShortForms(text, roots, []);
    expect(shortForms).toEqual([{ word: "snap", count: 2 }]);

    const res = sanitize(
      text,
      ["snapchat.com"],
      shortForms.map((s) => s.word),
      repDomain,
      repBrand
    );
    expect(res.text).toBe("x-example-access-tokens: a\nx-example-refresh-token: b");
  });

  it("8. matches fuzzy separators and camelCase for hyphenated domain brands", () => {
    const res = sanitize(
      "X-AcmePay-Id: 1\nacme_pay_session=abc\nAcme Pay is great",
      ["acme-pay.com"],
      [],
      repDomain,
      repBrand
    );
    expect(res.text).toBe("X-Example-Id: 1\nexample_session=abc\nExample is great");
  });

  it("9. detectShortForms ignores standard HTTP header names", () => {
    const res = detectShortForms(
      "Host: api.myportweb.am\nAuthorization: Bearer x",
      ["myportweb"],
      []
    );
    expect(res).toEqual([]);
  });

  it("10. findLeftovers detects leftover short prefix in output", () => {
    const res = findLeftovers("x-snap-a: 1", ["snapchat"], []);
    expect(res).toEqual([{ word: "snap", count: 1 }]);
  });

  it("11. findLeftovers returns empty when output is clean", () => {
    const res = findLeftovers("x-example-a: 1", ["snapchat"], []);
    expect(res).toEqual([]);
  });

  it("12. normal English word 'snapshot' in prose is NOT replaced by auto short-form", () => {
    const text = "Take a snapshot of the response before sending.";
    const roots = deriveRoots(["snapchat.com"], []);
    const shortForms = detectShortForms(text, roots, []);
    expect(shortForms).toEqual([]);

    const res = sanitize(
      text,
      ["snapchat.com"],
      shortForms.map((s) => s.word),
      repDomain,
      repBrand
    );
    expect(res.text).toBe(text);
  });
});
