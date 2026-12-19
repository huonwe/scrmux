package consts

import "database/sql"

var VERSION = "dev"
var COMMIT = "none"
var BUILD_TIME = "unknown"

var DATA_DIR string

var UDP_RANGE_START uint16
var UDP_RANGE_END uint16
var ICE_SERVERS []string

var DB *sql.DB

var DEMO_MODE bool

// func GetDataDir() string {
// 	return DATA_DIR
// }
// func GetWEBRTCUDPRangeStart() uint16 {
// 	return WEBRTC_UDP_RANGE_START
// }
// func GetWEBRTCUDPRangeEnd() uint16 {
// 	return WEBRTC_UDP_RANGE_END
// }
// func GetICEServers() []string {
// 	return ICE_SERVERS
// }

// func SetDataDir(dir string) {
// 	DATA_DIR = dir
// }

// func SetWEBRTCUDPRangeStart(start uint16) {
// 	WEBRTC_UDP_RANGE_START = start
// }

// func SetWEBRTCUDPRangeEnd(end uint16) {
// 	WEBRTC_UDP_RANGE_END = end
// }

// func SetICEServers(servers []string) {
// 	ICE_SERVERS = servers
// }
