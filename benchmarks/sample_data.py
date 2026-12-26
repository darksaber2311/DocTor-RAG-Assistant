"""Realistic enterprise knowledge-base chunks for Phase 0 benchmarking.

Generates distinct, domain-realistic chunks across 30, 100, and 300 sizes without
repeating identical text strings.
"""

from typing import Dict, List

# Core anchor chunks with distinct factual content used to verify retrieval relevance.
ANCHOR_CHUNKS: List[Dict] = [
    {
        "id": "policy-pto-001",
        "text": (
            "Paid Time Off (PTO) Carryover Policy: Full-time salaried employees accrue 20 days "
            "of PTO annually. Up to 5 unused PTO days may be carried over into the next calendar "
            "year and must be used by March 31. Unused days above the carryover cap expire on "
            "December 31 unless required otherwise by local labor law."
        ),
        "metadata": {"department": "HR", "doc": "employee_handbook_v4", "section": "PTO"},
    },
    {
        "id": "sec-mfa-001",
        "text": (
            "Multi-Factor Authentication (MFA) Standard: All engineering, finance, and HR "
            "accounts must enroll in phishing-resistant FIDO2 security keys or passkeys within "
            "48 hours of onboarding. SMS one-time passwords are deprecated and disallowed for "
            "production VPN, SSO, and source-code repository access."
        ),
        "metadata": {"department": "Security", "doc": "iam_policy_2026", "section": "MFA"},
    },
    {
        "id": "ops-sev1-001",
        "text": (
            "SEV-1 Incident Escalation Procedure: When customer-facing API availability drops "
            "below 99.0% for more than 3 consecutive minutes, the on-call SRE must declare a "
            "SEV-1 incident in PagerDuty, open the war-room bridge, appoint an Incident Commander, "
            "and post the first external status page update within 15 minutes."
        ),
        "metadata": {"department": "SRE", "doc": "incident_runbook", "section": "SEV-1"},
    },
    {
        "id": "fin-travel-001",
        "text": (
            "Corporate Travel Reimbursement Cap: Domestic economy airfare and hotel stays up to "
            "$260 per night in Tier-1 metro areas are pre-approved when booked at least 14 days "
            "in advance. Meal per diems are capped at $75 per day, and itemized receipts must be "
            "submitted in Expensify within 10 business days of trip completion."
        ),
        "metadata": {"department": "Finance", "doc": "travel_expense_policy", "section": "Caps"},
    },
    {
        "id": "eng-rag-001",
        "text": (
            "Internal Architecture Note — Client-Side Vector Caching: To keep serverless API "
            "costs at zero, document text chunks and precomputed 384-dimensional BGE-small "
            "embeddings are stored locally in the browser IndexedDB. Only the incoming query "
            "text is embedded server-side during retrieval."
        ),
        "metadata": {"department": "Engineering", "doc": "rag_arch_rfc_12", "section": "Storage"},
    },
]

BENCHMARK_QUESTIONS: List[Dict] = [
    {
        "question": "How many unused PTO days can employees carry over to next year?",
        "expected_id": "policy-pto-001",
        "expected_department": "HR",
    },
    {
        "question": "Are SMS codes allowed for production VPN and SSO access?",
        "expected_id": "sec-mfa-001",
        "expected_department": "Security",
    },
    {
        "question": "Within how many minutes must we update the status page during a SEV-1 outage?",
        "expected_id": "ops-sev1-001",
        "expected_department": "SRE",
    },
    {
        "question": "What is the nightly hotel limit and receipt deadline for business travel?",
        "expected_id": "fin-travel-001",
        "expected_department": "Finance",
    },
    {
        "question": "Where are precomputed document embeddings stored in the RAG architecture?",
        "expected_id": "eng-rag-001",
        "expected_department": "Engineering",
    },
]

_DEPARTMENTS = [
    "Engineering",
    "Security",
    "Finance",
    "HR",
    "Legal",
    "Procurement",
    "Customer Support",
    "SRE",
    "Product",
    "Data Platform",
]

_TOPICS = [
    ("database backup rotation", "automated snapshots every 6 hours with 35-day encrypted retention in cold storage"),
    ("vendor security questionnaire", "third-party SOC 2 Type II attestation review before granting production API tokens"),
    ("quarterly OKR calibration", "cross-functional alignment meetings led by directors during week 2 of each quarter"),
    ("code review SLA", "pull requests affecting critical checkout paths require two senior approvals within 24 hours"),
    ("equipment refresh lifecycle", "developer laptops are eligible for replacement every 36 months via IT asset portal"),
    ("data retention schedule", "audit logs are retained in immutable WORM buckets for 7 years to satisfy compliance"),
    ("API deprecation window", "external REST endpoints maintain backwards compatibility for at least 180 days post-notice"),
    ("onboarding buddy assignment", "new hires are paired with a tenured peer mentor for their first 30 working days"),
    ("cloud cost anomaly alert", "daily spend increases above 20% over the 14-day moving baseline trigger a Slack alert"),
    ("customer SLA credits", "monthly uptime between 99.0% and 99.9% qualifies enterprise accounts for a 10% service credit"),
    ("access recertification", "managers must review and attest to direct-report role permissions every 90 days"),
    ("GDPR deletion workflow", "verified erasure requests propagate across primary and replica stores within 30 calendar days"),
    ("feature flag cleanup", "stale rollout flags must be archived within two sprints after reaching 100% traffic"),
    ("purchase order threshold", "software renewals exceeding $15,000 require VP signature and legal redline clearance"),
    ("on-call handoff checklist", "outgoing engineers document open alerts, active mitigations, and pending deploys"),
]

_REGIONS = ["North America", "EMEA", "APAC", "LATAM", "Global"]
_SYSTEMS = [
    "Aurora PostgreSQL cluster",
    "Identity Gateway",
    "Billing Service",
    "Document Ingestion Worker",
    "Analytics Warehouse",
    "Partner Webhook Relay",
    "Internal Helpdesk Portal",
    "Artifact Registry",
    "CI/CD Deployment Pipeline",
    "Customer Notification Bus",
]
_CADENCES = ["weekly", "bi-weekly", "monthly", "quarterly", "semi-annual", "annual"]
_CONTROLS = [
    "TLS 1.3 encryption in transit and AES-256 encryption at rest",
    "least-privilege RBAC roles scoped to specific namespaces",
    "automated canary rollback triggered by elevated 5xx error rates",
    "peer-reviewed runbooks versioned inside the internal Git monorepo",
    "structured JSON audit logging forwarded to the central SIEM pipeline",
    "budget approval tracking recorded in the finance ERP system",
]


def generate_chunks(total_count: int) -> List[Dict]:
    """Return `total_count` unique, realistic enterprise chunks including anchor chunks."""
    if total_count < len(ANCHOR_CHUNKS):
        raise ValueError(f"total_count must be >= {len(ANCHOR_CHUNKS)}")

    chunks: List[Dict] = list(ANCHOR_CHUNKS)
    needed = total_count - len(ANCHOR_CHUNKS)

    for i in range(needed):
        dept = _DEPARTMENTS[i % len(_DEPARTMENTS)]
        topic, detail = _TOPICS[(i * 3 + i // len(_DEPARTMENTS)) % len(_TOPICS)]
        region = _REGIONS[(i * 2 + 1) % len(_REGIONS)]
        system = _SYSTEMS[(i * 5 + 3) % len(_SYSTEMS)]
        cadence = _CADENCES[(i + 2) % len(_CADENCES)]
        control = _CONTROLS[(i * 7 + 4) % len(_CONTROLS)]
        doc_num = 100 + i
        review_month = (i % 12) + 1
        review_year = 2026 + (i % 2)
        sla_hours = 4 + ((i * 3) % 44)
        version = f"v{(i % 4) + 1}.{(i % 9)}"

        text = (
            f"{dept} Standard {version} (Ref #{doc_num}, {region}): For {topic} covering the "
            f"{system}, teams must execute {detail}. Operations follow a {cadence} verification "
            f"cycle enforced with {control}. Escalation tickets for exceptions require triage "
            f"within {sla_hours} business hours, with the next scheduled policy review set for "
            f"{review_year}-{review_month:02d}."
        )
        chunks.append(
            {
                "id": f"doc-{dept.lower().replace(' ', '-')}-{doc_num}",
                "text": text,
                "metadata": {
                    "department": dept,
                    "region": region,
                    "doc": f"sop_{doc_num}_{version}",
                    "system": system,
                },
            }
        )

    return chunks
