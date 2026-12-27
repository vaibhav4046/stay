#!/usr/bin/env node
/**
 * Expected monthly cost of main.tf, from the public AWS price list (no account, no login).
 *
 *   npm run cost            (or: node infra/aws/cost.mjs eu-west-2)
 *
 * On-demand prices, 730 hours a month, no free tier, very low traffic. Tax is not included.
 */
const region = process.argv[2] || 'eu-west-2';
const HOURS = 730;
const source = (service) => `https://pricing.us-east-1.amazonaws.com/offers/v1.0/aws/${service}/current/${region}/index.json`;

const lists = {};
async function list(service) {
  lists[service] ??= fetch(source(service)).then(async (r) => {
    if (!r.ok) throw new Error(`${service}: HTTP ${r.status}`);
    return r.json();
  });
  return lists[service];
}

/** The one on-demand USD price of the products whose attributes match. Fails loudly when there is not exactly one. */
async function price(service, match) {
  const data = await list(service);
  const found = new Set();
  for (const product of Object.values(data.products)) {
    if (!match(product.attributes, product)) continue;
    for (const term of Object.values(data.terms.OnDemand[product.sku] ?? {})) {
      for (const dimension of Object.values(term.priceDimensions)) found.add(Number(dimension.pricePerUnit.USD));
    }
  }
  if (found.size !== 1) throw new Error(`${service}: expected one price, found ${[...found].join(', ') || 'none'}`);
  return { usd: [...found][0], published: data.publicationDate.slice(0, 10), service };
}

const usage = (suffix) => (a) => new RegExp(`^([A-Z0-9]+-)?${suffix}$`).test(a.usagetype ?? '');
const rows = [
  ['Fargate vCPU (0.25, always on)', 0.25 * HOURS, await price('AmazonECS', usage('Fargate-vCPU-Hours:perCPU'))],
  ['Fargate memory (0.5 GB)', 0.5 * HOURS, await price('AmazonECS', usage('Fargate-GB-Hours'))],
  ['Application Load Balancer', HOURS, await price('AWSELB', (a) => usage('LoadBalancerUsage')(a) && a.operation === 'LoadBalancing:Application')],
  ['Load balancer capacity (1 LCU)', HOURS, await price('AWSELB', (a) => usage('LCUUsage')(a) && a.operation === 'LoadBalancing:Application')],
  ['Public IPv4 (2 balancer, 1 task)', 3 * HOURS, await price('AmazonVPC', usage('PublicIPv4:InUseAddress'))],
  ['RDS db.t4g.micro PostgreSQL', HOURS, await price('AmazonRDS', (a) => a.instanceType === 'db.t4g.micro' && a.databaseEngine === 'PostgreSQL' && a.deploymentOption === 'Single-AZ' && usage('InstanceUsage:db.t4g.micro')(a))],
  ['RDS storage (20 GB gp3)', 20, await price('AmazonRDS', (a) => usage('RDS:GP3-Storage')(a) && a.databaseEngine === 'PostgreSQL')],
];

console.log(`AWS public price list, region ${region}, read ${new Date().toISOString().slice(0, 10)}\n`);
console.log('item                              quantity   USD each   USD/month   list published');
let total = 0;
for (const [name, quantity, p] of rows) {
  const month = quantity * p.usd;
  total += month;
  console.log(`${name.padEnd(33)} ${String(quantity).padStart(8)} ${p.usd.toFixed(5).padStart(10)} ${month.toFixed(2).padStart(11)}   ${p.published}`);
}
console.log(`${'TOTAL'.padEnd(54)} ${total.toFixed(2).padStart(9)}`);
console.log('\nNot counted: CloudWatch logs, ECR image storage, data sent to the internet, a domain name. Expect little at very low traffic.');
console.log(`Sources: ${Object.keys(lists).map(source).join('\n         ')}`);
