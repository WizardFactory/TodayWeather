/**
 * The state web/test/fake-aws.cjs starts from: one distribution with the app's
 * route function, header policy and two buckets. No real identifier.
 */
import { readFileSync } from "node:fs";

export const ACCOUNT = "123456789012";
export const POLICY_ID = "hp-123";
const ORIGINAL =
  "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; font-src 'self'; connect-src 'self' https://todayweather.wizardfactory.net; worker-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'none'";
const ROUTE_FUNCTION = new URL("../../../infra/web/static/route-request.js", import.meta.url);

export const deployment = ({ bucket, backup, distribution, csp = ORIGINAL }) => ({
  account: ACCOUNT,
  distribution: {
    id: distribution,
    etag: "E1",
    config: {
      Aliases: { Quantity: 1, Items: ["app.todayweather.ai"] },
      Origins: {
        Quantity: 1,
        Items: [
          {
            Id: "static-assets",
            DomainName: bucket + ".s3.ap-northeast-2.amazonaws.com",
            OriginPath: "",
            OriginAccessControlId: "E2OAC",
            S3OriginConfig: { OriginAccessIdentity: "" },
          },
        ],
      },
      CustomErrorResponses: { Quantity: 0, Items: [] },
      ViewerCertificate: {
        ACMCertificateArn:
          "arn:aws:acm:us-east-1:123456789012:certificate/abc",
        SslSupportMethod: "sni-only",
        MinimumProtocolVersion: "TLSv1.2_2021",
      },
      DefaultCacheBehavior: {
        TargetOriginId: "static-assets",
        ViewerProtocolPolicy: "redirect-to-https",
        CachePolicyId: "cache-1",
        ResponseHeadersPolicyId: POLICY_ID,
        FunctionAssociations: {
          Quantity: 1,
          Items: [
            {
              EventType: "viewer-request",
              FunctionARN:
                "arn:aws:cloudfront::123456789012:function/app-navigation",
            },
          ],
        },
      },
    },
  },
  functionCode: readFileSync(ROUTE_FUNCTION, "utf8"),
  headersPolicy: {
    id: POLICY_ID,
    etag: "H1",
    config: {
      Name: "app-headers",
      Comment: "app.todayweather.ai security headers",
      SecurityHeadersConfig: {
        ContentSecurityPolicy: {
          Override: true,
          ContentSecurityPolicy: csp,
        },
        ContentTypeOptions: { Override: true },
        FrameOptions: { FrameOption: "DENY", Override: true },
        ReferrerPolicy: { ReferrerPolicy: "no-referrer", Override: true },
        StrictTransportSecurity: {
          AccessControlMaxAgeSec: 31536000,
          IncludeSubdomains: false,
          Preload: false,
          Override: true,
        },
      },
      CustomHeadersConfig: {
        Quantity: 1,
        Items: [
          {
            Header: "Permissions-Policy",
            Value: "geolocation=(self)",
            Override: true,
          },
        ],
      },
    },
  },
  cachePolicy: {
    MinTTL: 0,
    DefaultTTL: 0,
    MaxTTL: 31536000,
    ParametersInCacheKeyAndForwardedToOrigin: {
      CookiesConfig: { CookieBehavior: "none" },
      HeadersConfig: { HeaderBehavior: "none" },
      QueryStringsConfig: { QueryStringBehavior: "none" },
    },
  },
  certificate: {
    Status: "ISSUED",
    NotAfter: "2099-01-01T00:00:00Z",
    DomainName: "app.todayweather.ai",
  },
  buckets: {
    [bucket]: { versioning: "Enabled", objects: {} },
    [backup]: { versioning: "Enabled", blockPublic: true, objects: {} },
  },
});
