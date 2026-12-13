# The id of the newest live-assets artifact that hasn't expired, or nothing, from the pages of
# `gh api --paginate --slurp`. The list keeps expired artifacts, whose download answers 410, and
# GitHub doesn't document its order.
[.[].artifacts[] | select(.expired | not)] | max_by(.created_at) | .id // empty
