-- Smallest possible smoke test for scripts/smoke-test.sh.
-- It proves a Luau Execution task can start in the TEST place, read the
-- data model and print. smoke-test.sh fails on any log line "SMOKE FAIL".
local ok, err = pcall(function()
	assert(game:GetService("Workspace") ~= nil, "Workspace missing")
end)
if ok then
	print("SMOKE PASS")
else
	print("SMOKE FAIL: " .. tostring(err))
end
return ok
