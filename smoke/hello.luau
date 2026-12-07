-- Smallest possible smoke test for scripts/smoke-test.sh.
-- It proves a Luau Execution task can start in the TEST place, read the
-- data model and print. smoke-test.sh passes it only on a "SMOKE PASS" line, no "SMOKE FAIL"
-- line and a return value of true.
local ok, err = pcall(function()
	assert(game:GetService("Workspace") ~= nil, "Workspace missing")
end)
if ok then
	print("SMOKE PASS")
else
	print("SMOKE FAIL: " .. tostring(err))
end
return ok
