"""Customer-facing release status for immobilizer key learning.

A simulator, an entitlement, or a configured Stripe price does not make
production key learning available. Changing this release decision requires a
separate review of licensed support and signed physical compatibility evidence.
"""

from typing import Final

IMMO_SALE_AVAILABLE: Final = False
IMMO_AVAILABILITY: Final = "simulator_only"
IMMO_UNAVAILABLE_MESSAGE: Final = (
    "Key programming is simulator-only in this release and is not available for purchase."
)
