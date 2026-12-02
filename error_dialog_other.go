//go:build !windows

package main

func showErrorDialog(_, _ string) error {
	return nil
}
