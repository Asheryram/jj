import { Injectable } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import { checkOwnership, checkServing, type CheckResult } from './domain-checks'

/** What the frontend's index.html carries, on every host it is served from. */
export const DEFAULT_SERVE_MARKER = 'name="jkbk-platform"'

/**
 * The two network questions about an agent's domain, behind one injectable so
 * the billing and state logic can be tested without touching the network.
 */
@Injectable()
export class DomainChecker {
  constructor(private readonly config: ConfigService) {}

  ownership(domain: string, token: string): Promise<CheckResult> {
    return checkOwnership(domain, token)
  }

  serving(domain: string): Promise<CheckResult> {
    const marker = this.config.get<string>('DOMAIN_SERVE_MARKER')?.trim() || DEFAULT_SERVE_MARKER
    return checkServing(domain, marker)
  }
}
