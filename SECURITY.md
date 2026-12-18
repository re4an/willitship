# Security policy

WillItShip runs locally and never sends your code or environment anywhere.

If you find a vulnerability — for example a way for a scanned repository
to make WillItShip execute code, write outside the project directory, or
leak a secret value into a report — please report it privately through
GitHub's "Report a vulnerability" flow on this repository instead of
opening a public issue.

Note that WillItShip reports credential-shaped strings by file and type
only; it never prints the matched value.
