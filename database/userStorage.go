package db

import (
	"os"
	"path/filepath"
	"scrmux/consts"
)

func SaveUserStorage(userID string, keyName string, data []byte) error {
	data_dir := consts.DATA_DIR
	file_path := filepath.Join(
		data_dir,
		"users",
		userID,
		keyName,
	)
	err := os.MkdirAll(filepath.Dir(file_path), 0755)
	if err != nil {
		return err
	}
	err = os.WriteFile(file_path, data, 0644)
	if err != nil {
		return err
	}
	return nil
}

func LoadUserStorage(userID string, keyName string) ([]byte, error) {
	data_dir := consts.DATA_DIR
	file_path := filepath.Join(
		data_dir,
		"users",
		userID,
		keyName,
	)
	data, err := os.ReadFile(file_path)
	if err != nil {
		return nil, err
	}
	return data, nil
}
