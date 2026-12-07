'use client';

import Link from 'next/link';
import { useEffect, useMemo, useState } from 'react';

type QuickLink = {
  id: string;
  title: string;
  description: string;
  href?: string;
};

type QuickLinkSection = {
  title: string;
  links: QuickLink[];
};

const RECENT_KEY = 'pixiedvc.admin.recent';

const SECTIONS: QuickLinkSection[] = [
  {
    title: 'Operations',
    links: [
      {
        id: 'matching',
        title: 'Matching Queue',
        description: 'Review and manage active matches.',
        href: '/admin/matching',
      },
      {
        id: 'requests',
        title: 'Guest Requests',
        description: 'Review and promote guest requests.',
        href: '/admin/guests',
      },
      {
        id: 'inbox',
        title: 'Inbox',
        description: 'Reply to support handoffs and website inquiries.',
        href: '/admin/inbox',
      },
      {
        id: 'owners',
        title: 'Owners',
        description: 'Manage owner profiles and inventory.',
        href: '/admin/owners',
      },
      {
        id: 'users',
        title: 'Users',
        description: 'Review auth users, display names, full names, and providers.',
        href: '/admin/users',
      },
      {
        id: 'image-gallery',
        title: 'Image Gallery',
        description: 'Review internally referenced image URLs in one gallery view.',
        href: '/admin/image-gallery',
      },
      {
        id: 'owner-verifications',
        title: 'Owner Verifications',
        description: 'Review and approve owner verification flows.',
        href: '/admin/owners/verifications',
      },
      {
        id: 'guests',
        title: 'Guests',
        description: 'Track guest submissions and statuses.',
        href: '/admin/guests',
      },
      {
        id: 'rentals',
        title: 'Rentals',
        description: 'Review live rentals and milestones.',
        href: '/admin/rentals',
      },
      {
        id: 'ready-stays',
        title: 'Ready Stays',
        description: 'Monitor instant-book listings and statuses.',
        href: '/admin/ready-stays',
      },
      {
        id: 'liquidation-opportunities',
        title: 'Liquidation Opportunities',
        description: 'Review expiring-points and short-notice owner submissions.',
        href: '/admin/liquidation-opportunities',
      },
    ],
  },
  {
    title: 'Finance / Reports',
    links: [
      {
        id: 'affiliates',
        title: 'Affiliates',
        description: 'Manage affiliate profiles, tiers, and statuses.',
        href: '/admin/affiliates',
      },
      {
        id: 'affiliate-applications',
        title: 'Affiliate Applications',
        description: 'Review pending affiliate applications.',
        href: '/admin/affiliates/applications',
      },
      {
        id: 'affiliate-analytics',
        title: 'Affiliate Analytics',
        description: 'Review affiliate traffic, conversions, and performance.',
        href: '/admin/analytics?tab=affiliates',
      },
      {
        id: 'website-analytics',
        title: 'Website Analytics',
        description: 'View website visitors, pageviews, top pages, and referrers.',
        href: '/admin/analytics?tab=traffic',
      },
      {
        id: 'partner-applications',
        title: 'Partner Applications',
        description: 'Review inbound advisor, affiliate, and service partner forms.',
        href: '/admin/partners/applications',
      },
      {
        id: 'ledger',
        title: 'Finance Ledger',
        description: 'Aggregate payments, splits, and totals.',
        href: '/admin/reports/ledger',
      },
      {
        id: 'earnings-report',
        title: 'Earnings Report',
        description: 'View reservation estimates, recorded payments, and download CSV reports.',
        href: '/admin/reports/earnings',
      },
      {
        id: 'affiliate-payouts',
        title: 'Affiliate Payouts',
        description: 'Review affiliate payouts and status.',
        href: '/admin/affiliates/payouts',
      },
      {
        id: 'payouts',
        title: 'Owner Payouts',
        description: 'Track owner payout timing and status.',
        href: '/admin/payouts',
      },
      {
        id: 'transactions',
        title: 'Transactions',
        description: 'Detailed payment transaction log.',
      },
    ],
  },
  {
    title: 'Content / SEO',
    links: [
      {
        id: 'testimonials',
        title: 'Testimonials',
        description: 'Approve and manage testimonials.',
        href: '/admin/testimonials',
      },
      {
        id: 'resort-photos',
        title: 'Resort Photos',
        description: 'Manage resort media and galleries.',
        href: '/admin/tools/resort-photos',
      },
      {
        id: 'content',
        title: 'Guides / Content Admin',
        description: 'Manage blog, guides, and SEO content.',
      },
      {
        id: 'resorts',
        title: 'Resorts Admin',
        description: 'Edit resorts and availability data.',
      },
    ],
  },
  {
    title: 'Email / Campaigns',
    links: [
      {
        id: 'subscribers',
        title: 'Subscribers',
        description: 'Review subscriber counts, segments, and lifecycle activity.',
        href: '/admin/subscribers',
      },
      {
        id: 'emails',
        title: 'Email Logs',
        description: 'Inspect outbound email delivery, metadata, and failures.',
        href: '/admin/emails',
      },
      {
        id: 'automation-health',
        title: 'Automation Health',
        description: 'Monitor welcome sequence and other email automation runs.',
        href: '/admin/automation',
      },
      {
        id: 'welcome-sequence-previews',
        title: 'Welcome Email Previews',
        description: 'Preview and test-send the welcome sequence emails.',
        href: '/admin/emails/welcome-sequence',
      },
      {
        id: 'campaigns',
        title: 'Campaign Manager',
        description: 'Create, edit, test, and send newsletter campaign drafts.',
        href: '/admin/campaigns',
      },
      {
        id: 'new-campaign',
        title: 'New Campaign',
        description: 'Jump straight into creating a newsletter campaign draft.',
        href: '/admin/campaigns/new',
      },
    ],
  },
  {
    title: 'System',
    links: [
      {
        id: 'promotions',
        title: 'Promotions',
        description: 'Control enrollment switches for guest and owner perks.',
        href: '/admin/promotions',
      },
      {
        id: 'compliance',
        title: 'Compliance',
        description: 'SOC readiness, audit log, access reviews, incidents, vendors & policies.',
        href: '/admin/compliance',
      },
      {
        id: 'audit',
        title: 'Audit Log',
        description: 'View admin audit trail events.',
      },
      {
        id: 'settings',
        title: 'Settings',
        description: 'System-wide configuration settings.',
      },
      {
        id: 'inventory',
        title: 'Private Inventory',
        description: 'Manage private inventory listings.',
        href: '/admin/private-inventory',
      },
      {
        id: 'testing-qa',
        title: 'Testing / QA',
        description: 'Create and manage test Ready Stays for checkout and email validation.',
        href: '/admin/testing',
      },
      {
        id: 'platform-tools',
        title: 'Platform Tools',
        description: 'Run guarded operational reset tools for test data.',
        href: '/admin/platform-tools',
      },
    ],
  },
];

function loadRecent(): QuickLink[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(RECENT_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as QuickLink[];
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((item) => item.href);
  } catch {
    return [];
  }
}

function saveRecent(next: QuickLink[]) {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(RECENT_KEY, JSON.stringify(next.slice(0, 3)));
  } catch {
    // ignore
  }
}

export default function QuickLinksPanel() {
  const [recentLinks, setRecentLinks] = useState<QuickLink[]>([]);

  useEffect(() => {
    setRecentLinks(loadRecent());
  }, []);

  const activeSections = useMemo(() => {
    return SECTIONS.map((section) => ({
      ...section,
      links: section.links.filter((link) => link.href || link.description),
    }));
  }, []);

  function handleRecent(link: QuickLink) {
    if (!link.href) return;
    const next = [link, ...recentLinks.filter((item) => item.href !== link.href)];
    setRecentLinks(next.slice(0, 3));
    saveRecent(next);
  }

  return (
    <section className="space-y-6 rounded-3xl border border-[#3a3a3a] bg-[#2f2f2f] p-6 shadow-sm">
      <div className="space-y-2">
        <p className="text-xs uppercase tracking-[0.3em] text-[#8e8ea0]">Quick Links</p>
        <h2 className="text-xl font-semibold" style={{ color: '#64748b' }}>Admin Console</h2>
        <p className="text-sm text-[#b4b4b4]">
          Jump directly to the most-used admin workspaces.
        </p>
      </div>

      {recentLinks.length ? (
        <div className="space-y-2">
          <p className="text-xs uppercase tracking-[0.2em] text-[#8e8ea0]">Recently used</p>
          <div className="flex flex-wrap gap-2">
            {recentLinks.map((link) => (
              <Link
                key={link.id}
                href={link.href ?? '#'}
                onClick={() => handleRecent(link)}
                className="rounded-full border border-[#3a3a3a] bg-[#212121] px-3 py-1 text-xs text-[#b4b4b4] hover:bg-[#171717] hover:text-[#ececec]"
              >
                {link.title}
              </Link>
            ))}
          </div>
        </div>
      ) : null}

      <div className="grid gap-6 lg:grid-cols-2">
        {activeSections.map((section) => (
          <div key={section.title} className="space-y-3">
            <p className="text-xs uppercase tracking-[0.2em] text-[#8e8ea0]">
              {section.title}
            </p>
            <div className="grid gap-3">
              {section.links.map((link) => {
                if (link.href) {
                  return (
                    <Link
                      key={link.id}
                      href={link.href}
                      onClick={() => handleRecent(link)}
                      className="group rounded-2xl border border-[#3a3a3a] bg-[#212121] p-4 text-left transition hover:bg-[#171717] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#8e8ea0]"
                    >
                      <div className="flex items-center justify-between gap-4">
                        <div className="space-y-1">
                          <p className="text-sm font-semibold text-[#ececec]">{link.title}</p>
                          <p className="text-xs text-[#b4b4b4]">{link.description}</p>
                        </div>
                        <span className="text-xs text-[#8e8ea0] transition group-hover:text-[#ececec]">
                          Open →
                        </span>
                      </div>
                    </Link>
                  );
                }
                return (
                  <div
                    key={link.id}
                    className="rounded-2xl border border-dashed border-[#3a3a3a] bg-[#2a2a2a] p-4 text-left text-[#8e8ea0]"
                  >
                    <p className="text-sm font-semibold text-[#b4b4b4]">{link.title}</p>
                    <p className="text-xs text-[#8e8ea0]">{link.description}</p>
                    <p className="mt-2 text-[11px] uppercase tracking-[0.2em] text-[#8e8ea0]">
                      Coming soon
                    </p>
                  </div>
                );
              })}
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}
