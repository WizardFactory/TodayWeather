import type { QueryClient } from "@tanstack/react-query";
import type { CoordinateWarnings, SelectionScope, Weather } from "@todayweather/core";
import { hasWarningAuthority } from "./forecast-presentation";
import { SelectionProducts, type SelectionTarget } from "./regional-weather";

type Ticket = NonNullable<ReturnType<SelectionProducts["dispatch"]>>;
type Product = Ticket["target"]["product"];
type Accepted = { ticket: Ticket; decoded: object; cacheHash: string };

const clients = new WeakMap<QueryClient, ForecastProducts>();

/** Lifetime follows the QueryClient while visit authority follows the mounted forecast. */
export function forecastProducts(client: QueryClient) {
  const existing = clients.get(client);
  if (existing) return existing;
  const created = new ForecastProducts(client);
  clients.set(client, created);
  return created;
}

class ForecastProducts {
  readonly products = new SelectionProducts();
  private visit?: symbol;
  private key?: string;
  private accepted = new Map<string, Accepted>();
  private active = new Map<Product, Accepted>();
  private targets = new Map<Product, SelectionTarget>();
  private country: string | null = null;

  constructor(client: QueryClient) {
    client.getQueryCache().subscribe(event => {
      if (event.type !== "removed") return;
      for (const [id, receipt] of this.accepted) {
        if (receipt.cacheHash !== event.query.queryHash) continue;
        this.accepted.delete(id);
        if (this.active.get(receipt.ticket.target.product) === receipt) {
          this.active.delete(receipt.ticket.target.product);
          this.products.invalidate(receipt.ticket.target.product);
        }
      }
    });
  }

  synchronize(visit: symbol, key: string, scope: SelectionScope, targets: SelectionTarget[], now: number, zone?: string) {
    const next = new Map(targets.map(target => [target.product, target]));
    if (this.visit === visit && this.key === key) {
      this.products.resolve(scope, targets);
      for (const [product, receipt] of this.active) {
        const target = next.get(product);
        if (scope.country !== this.country || !target || this.targetKey(target) !== this.targetKey(receipt.ticket.target))
          this.active.delete(product);
      }
    } else {
      this.visit = visit;
      this.key = key;
      this.active.clear();
      this.products.enter(scope, targets);
      if (scope.status === "offline" || scope.status === "cache" || scope.status === "unavailable")
        this.accepted.clear();
      for (const [identity, receipt] of this.accepted) {
        if (receipt.ticket.target.product === "warnings" &&
            !hasWarningAuthority(receipt.decoded as CoordinateWarnings, receipt.ticket.scope.country, now)) {
          this.accepted.delete(identity);
          continue;
        }
        if (this.products.reuse(receipt.ticket, now, zone))
          this.active.set(receipt.ticket.target.product, receipt);
      }
    }
    this.country = scope.country;
    this.targets = next;
  }

  leave(visit: symbol) {
    if (visit !== this.visit) return;
    this.visit = undefined;
    this.key = undefined;
    this.products.enter({
      placeId: "", generation: "", language: "", airUnit: "", version: "", country: null, status: "live",
    }, []);
    this.active.clear();
    this.targets.clear();
  }

  dispatch(visit: symbol, product: Product) {
    return visit === this.visit ? this.products.dispatch(product) : undefined;
  }

  complete(visit: symbol, ticket: Ticket, decoded: object | undefined, cacheHash: string, now: number, zone?: string) {
    if (visit !== this.visit || !decoded) return;
    const product = ticket.target.product;
    if (product === "warnings") {
      const warning = decoded as CoordinateWarnings;
      if (!hasWarningAuthority(warning, ticket.scope.country, now)) return;
      if (!warning.warnings.length) {
        if (this.products.accept(ticket, null, now, zone)) {
          this.accepted.delete(ticket.identity);
          this.active.delete(product);
        }
        return;
      }
    }
    if (!this.products.accept(ticket, decoded, now, zone)) return;
    const receipt = { ticket, decoded, cacheHash };
    this.accepted.set(ticket.identity, receipt);
    this.active.set(product, receipt);
  }

  warning(visit: symbol, scope: SelectionScope, now: number) {
    const receipt = this.active.get("warnings");
    if (this.visit !== visit || !receipt || scope.country !== this.country) return;
    const warning = receipt.decoded as CoordinateWarnings;
    return hasWarningAuthority(warning, scope.country, now) ? warning : undefined;
  }

  input(visit: symbol, scope: SelectionScope, now: number, weather?: Weather) {
    return this.visit === visit ? this.products.input(scope, now, weather) : { facts: [] };
  }

  private targetKey(target: SelectionTarget) {
    return JSON.stringify(target);
  }
}
