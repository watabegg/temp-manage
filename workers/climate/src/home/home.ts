import { DurableObject } from "cloudflare:workers";
import type { Env } from "../adapters/ports";
import { sensorPort, acPort, weatherPort } from "../adapters/ports";
import { FcmNotifier } from "../adapters/fcm";
import { Repository } from "./repository";
import { HomeService } from "./service";
import { createHomeApp } from "../http/router";
export class Home extends DurableObject<Env> {
  readonly service: HomeService;
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    const clock = { now: () => Date.now() },
      repo = new Repository(ctx.storage, clock);
    this.service = new HomeService(repo, env, {
      clock,
      sensor: sensorPort(env),
      ac: acPort(env),
      weather: weatherPort(env),
      notifier: new FcmNotifier(
        env,
        clock,
        (n, destination) =>
          repo.registration()?.destination === destination &&
          this.service.notificationCurrent(n),
      ),
    });
  }
  async fetch(request: Request): Promise<Response> {
    return createHomeApp(this.service).fetch(request);
  }
  optimizer(requestId: string) {
    return this.service.optimizer(requestId);
  }
  async tick(scheduledTime: number): Promise<void> {
    await this.service.tick(scheduledTime);
  }
}
