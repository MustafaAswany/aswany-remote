package main

import "errors"

// No virtual game controller on the Mac: driving falls back to keys / mouse.
const padSupported = false

func padReady() bool                                       { return false }
func padPlug() bool                                        { return false }
func padUpdate(buttons uint16, lt, rt uint8, lx, ly int16) {}
func padUnplug()                                           {}
func padInstall() error                                    { return errors.New("not supported") }
func padLibCheck() error                                   { return nil }
