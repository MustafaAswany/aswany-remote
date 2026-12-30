//go:build !windows

package main

import "errors"

// Only Windows keeps normal programs from controlling administrator windows.
func beBlocked() bool          { return stubBlocked() }
func beUnblock(ui string) bool { return stubUnblock() }
func beTaskManager() error     { return errors.New("windows only") }
